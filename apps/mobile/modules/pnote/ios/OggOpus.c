/*
 * See OggOpus.h. Byte-for-byte behaviour mirrors
 * apps/mobile/modules/pnote/android/src/main/java/com/weknora/pnote/OpusOgg.kt:
 * one packet per page, BOS on OpusHead, EOS on the last audio page, granule
 * advancing 960 ticks (20 ms at 48 kHz) per packet.
 */
#include "OggOpus.h"

#include <stdlib.h>
#include <string.h>

#define PAGE_HEADER_BYTES 27
#define SEGMENT_TABLE_BYTES 1
#define MAX_PACKET_BYTES 255

/* OpusHead: version 1, mono, no pre-skip, input rate 16 kHz, no gain, mapping
 * family 0. The card reports 16 kHz mono, and granules stay on Opus' fixed
 * 48 kHz clock, which is why the two numbers differ. */
static const uint8_t kOpusHead[19] = {'O', 'p', 'u', 's', 'H', 'e', 'a', 'd', 1, 1, 0, 0,
                                      0x80, 0x3E, 0, 0, 0, 0, 0};

/* OpusTags: vendor "Guohe", no user comments. */
static const uint8_t kOpusTags[21] = {'O', 'p', 'u', 's', 'T', 'a', 'g', 's', 5, 0, 0, 0,
                                      'G', 'u', 'o', 'h', 'e', 0, 0, 0, 0};

static uint32_t crc_table[256];
static int crc_table_ready = 0;

/* CRC-32/MPEG-2 as Ogg specifies it: MSB first, zero initial value, no final
 * XOR. zlib's CRC-32 is the reflected variant and would silently produce files
 * every decoder rejects, so this table is not interchangeable with it.
 *
 * The one-time init is idempotent and only ever writes identical values, so a
 * benign race between two transfers is acceptable; transfers are serialised on
 * one BLE channel anyway. */
static void crc_init(void) {
  for (int index = 0; index < 256; index++) {
    uint32_t value = (uint32_t)index << 24;
    for (int bit = 0; bit < 8; bit++) {
      value = (value & 0x80000000u) ? ((value << 1) ^ 0x04c11db7u) : (value << 1);
    }
    crc_table[index] = value;
  }
  crc_table_ready = 1;
}

static uint32_t ogg_crc(const uint8_t *data, size_t length) {
  if (!crc_table_ready) {
    crc_init();
  }
  uint32_t crc = 0;
  for (size_t i = 0; i < length; i++) {
    const uint32_t index = ((crc >> 24) ^ data[i]) & 0xffu;
    crc = (crc << 8) ^ crc_table[index];
  }

  return crc;
}

static void write_le32(uint8_t *target, uint32_t value) {
  target[0] = (uint8_t)(value & 0xffu);
  target[1] = (uint8_t)((value >> 8) & 0xffu);
  target[2] = (uint8_t)((value >> 16) & 0xffu);
  target[3] = (uint8_t)((value >> 24) & 0xffu);
}

static void write_le64(uint8_t *target, uint64_t value) {
  for (int i = 0; i < 8; i++) {
    target[i] = (uint8_t)((value >> (8 * i)) & 0xffu);
  }
}

/* Writes one page holding a single whole packet and returns the new cursor. */
static uint8_t *write_page(uint8_t *cursor, const uint8_t *packet, size_t packet_length, uint64_t granule,
                           uint8_t header_type, uint32_t serial, uint32_t sequence) {
  uint8_t *page = cursor;
  memcpy(page, "OggS", 4);
  page[4] = 0; /* stream structure version */
  page[5] = header_type;
  write_le64(page + 6, granule);
  write_le32(page + 14, serial);
  write_le32(page + 18, sequence);
  write_le32(page + 22, 0); /* checksum placeholder, filled once the page is whole */
  page[26] = 1;             /* one segment */
  page[27] = (uint8_t)packet_length;
  memcpy(page + PAGE_HEADER_BYTES + SEGMENT_TABLE_BYTES, packet, packet_length);

  const size_t page_length = PAGE_HEADER_BYTES + SEGMENT_TABLE_BYTES + packet_length;
  write_le32(page + 22, ogg_crc(page, page_length));

  return cursor + page_length;
}

int OggOpusWrapFrames(const uint8_t *frames, size_t frames_len, uint32_t serial, uint8_t **out_bytes,
                      size_t *out_len) {
  if (out_bytes == NULL || out_len == NULL) {
    return -1;
  }
  *out_bytes = NULL;
  *out_len = 0;

  if (frames == NULL || frames_len == 0 || frames_len % OGG_OPUS_FRAME_BYTES != 0) {
    return -1;
  }

  const size_t packet_count = frames_len / OGG_OPUS_FRAME_BYTES;
  const size_t head_page = PAGE_HEADER_BYTES + SEGMENT_TABLE_BYTES + sizeof(kOpusHead);
  const size_t tags_page = PAGE_HEADER_BYTES + SEGMENT_TABLE_BYTES + sizeof(kOpusTags);
  const size_t audio_page = PAGE_HEADER_BYTES + SEGMENT_TABLE_BYTES + OGG_OPUS_FRAME_BYTES;
  const size_t total = head_page + tags_page + packet_count * audio_page;

  uint8_t *buffer = malloc(total);
  if (buffer == NULL) {
    return -1;
  }

  uint8_t *cursor = write_page(buffer, kOpusHead, sizeof(kOpusHead), 0, 0x02 /* BOS */, serial, 0);
  cursor = write_page(cursor, kOpusTags, sizeof(kOpusTags), 0, 0x00, serial, 1);

  uint64_t granule = 0;
  for (size_t index = 0; index < packet_count; index++) {
    granule += OGG_OPUS_GRANULE_PER_PACKET;
    const uint8_t header_type = (index + 1 == packet_count) ? 0x04 /* EOS */ : 0x00;
    cursor = write_page(cursor, frames + index * OGG_OPUS_FRAME_BYTES, OGG_OPUS_FRAME_BYTES, granule,
                        header_type, serial, (uint32_t)(index + 2));
  }

  *out_bytes = buffer;
  *out_len = (size_t)(cursor - buffer);

  return 0;
}

void OggOpusFree(void *ptr) { free(ptr); }

/* Compile-time guard: a packet larger than one segment would need a multi-value
 * segment table, which this writer deliberately does not implement. */
typedef char ogg_opus_frame_fits_in_one_segment[(OGG_OPUS_FRAME_BYTES <= MAX_PACKET_BYTES) ? 1 : -1];
