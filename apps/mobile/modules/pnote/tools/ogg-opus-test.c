/*
 * Local test for the Ogg Opus wrapper. Runs on Windows (MinGW gcc) so the only
 * part of the iOS bridge with pure logic does not need a Mac or CI to verify.
 *
 * Two independent sources of truth:
 *   1. `mock-note.ogg` comes from a real encoder, so recomputing every page's
 *      CRC and matching the stored value proves the CRC implementation rather
 *      than just checking the writer against itself.
 *   2. `tools/test-ogg-opus.sh` runs ffprobe on the generated file: if the
 *      demuxer reports an opus stream with the expected duration, the container
 *      is well formed (a wrong granule or a missing EOS page shows up as N/A).
 *
 * usage: ogg-opus-test <real.ogg> <wrapped-out.ogg>
 */
#include "../ios/OggOpus.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PAGE_HEADER_BYTES 27
#define OPUS_HEAD_PAYLOAD_BYTES 19
#define OPUS_TAGS_PAYLOAD_BYTES 21

static uint32_t crc_table[256];
static int crc_ready = 0;

/* Ogg's checksum: CRC-32/MPEG-2 (poly 0x04c11db7, MSB first, no reflection,
 * zero initial value, no final XOR). Deliberately not zlib's CRC-32, which is
 * the reflected variant and would look plausible while failing on real files. */
static void crc_init(void) {
  if (crc_ready) {
    return;
  }
  for (int i = 0; i < 256; i++) {
    uint32_t value = (uint32_t)i << 24;
    for (int bit = 0; bit < 8; bit++) {
      value = (value & 0x80000000u) ? ((value << 1) ^ 0x04c11db7u) : (value << 1);
    }
    crc_table[i] = value;
  }
  crc_ready = 1;
}

static uint32_t ogg_crc(const uint8_t *data, size_t len) {
  uint32_t crc = 0;
  for (size_t i = 0; i < len; i++) {
    const uint32_t index = ((crc >> 24) ^ data[i]) & 0xffu;
    crc = (crc << 8) ^ crc_table[index];
  }
  return crc;
}

static uint32_t read_le32(const uint8_t *data) {
  return (uint32_t)data[0] | ((uint32_t)data[1] << 8) | ((uint32_t)data[2] << 16) | ((uint32_t)data[3] << 24);
}

static uint64_t read_le64(const uint8_t *data) {
  uint64_t value = 0;
  for (int i = 7; i >= 0; i--) {
    value = (value << 8) | data[i];
  }
  return value;
}

typedef struct {
  uint8_t header_type;
  uint64_t granule;
  uint32_t serial;
  uint32_t sequence;
  size_t offset;
  size_t length;
  size_t payload_offset;
  size_t payload_length;
} Page;

static int page_read(const uint8_t *data, size_t size, size_t offset, Page *page) {
  if (offset + PAGE_HEADER_BYTES > size) {
    return 0;
  }
  if (memcmp(data + offset, "OggS", 4) != 0) {
    return 0;
  }
  const int segments = data[offset + 26];
  const size_t header = PAGE_HEADER_BYTES + (size_t)segments;
  if (offset + header > size) {
    return 0;
  }
  size_t body = 0;
  for (int i = 0; i < segments; i++) {
    body += data[offset + PAGE_HEADER_BYTES + (size_t)i];
  }
  if (offset + header + body > size) {
    return 0;
  }
  page->header_type = data[offset + 5];
  page->granule = read_le64(data + offset + 6);
  page->serial = read_le32(data + offset + 14);
  page->sequence = read_le32(data + offset + 18);
  page->offset = offset;
  page->length = header + body;
  page->payload_offset = offset + header;
  page->payload_length = body;

  return 1;
}

static int fail(const char *message) {
  printf("FAIL %s\n", message);

  return 1;
}

/* Every page carries a CRC over itself with the checksum field zeroed. A real
 * encoder produced this file, so matching it is evidence the table and the
 * byte order are right. */
static int check_real_file(const uint8_t *data, size_t size) {
  crc_init();

  uint8_t *scratch = malloc(size);
  if (!scratch) {
    return fail("out of memory");
  }

  int pages = 0;
  size_t offset = 0;
  Page page;
  while (offset < size) {
    if (!page_read(data, size, offset, &page)) {
      printf("FAIL real file: malformed page at offset %zu (read %d pages)\n", offset, pages);
      free(scratch);

      return 1;
    }
    const uint32_t stored = read_le32(data + page.offset + 22);
    memcpy(scratch, data + page.offset, page.length);
    memset(scratch + 22, 0, 4);
    const uint32_t computed = ogg_crc(scratch, page.length);
    if (stored != computed) {
      printf("FAIL real file page %d: stored 0x%08x computed 0x%08x\n", pages, stored, computed);
      free(scratch);

      return 1;
    }
    pages += 1;
    offset += page.length;
  }
  free(scratch);

  if (pages == 0) {
    return fail("real file has no pages");
  }

  printf("ok   crc: %d pages of mock-note.ogg match their stored checksum\n", pages);

  return 0;
}

static int check_wrapped_file(const uint8_t *data, size_t size, size_t frame_count) {
  const size_t expected = (PAGE_HEADER_BYTES + 1 + OPUS_HEAD_PAYLOAD_BYTES) +
                          (PAGE_HEADER_BYTES + 1 + OPUS_TAGS_PAYLOAD_BYTES) +
                          frame_count * (PAGE_HEADER_BYTES + 1 + OGG_OPUS_FRAME_BYTES);
  if (size != expected) {
    printf("FAIL wrapped size %zu expected %zu\n", size, expected);

    return 1;
  }

  const size_t page_count = frame_count + 2;
  uint8_t *scratch = malloc(size);
  if (!scratch) {
    return fail("out of memory");
  }

  int result = 0;
  size_t offset = 0;
  Page page;
  for (size_t index = 0; index < page_count; index++) {
    if (!page_read(data, size, offset, &page)) {
      printf("FAIL wrapped page %zu unreadable\n", index);
      result = 1;
      break;
    }
    /* Every page must carry exactly one whole packet here: a split packet would
     * need continuation flags the server side is not expecting. */
    if (page.payload_length == 0) {
      printf("FAIL wrapped page %zu is empty\n", index);
      result = 1;
      break;
    }
    const uint32_t stored = read_le32(data + page.offset + 22);
    memcpy(scratch, data + page.offset, page.length);
    memset(scratch + 22, 0, 4);
    if (ogg_crc(scratch, page.length) != stored) {
      printf("FAIL wrapped page %zu checksum mismatch\n", index);
      result = 1;
      break;
    }
    if (page.sequence != index) {
      printf("FAIL wrapped page %zu sequence %u\n", index, page.sequence);
      result = 1;
      break;
    }
    if (index == 0) {
      if (page.header_type != 0x02) {
        result = fail("first page must be BOS");
        break;
      }
      if (memcmp(data + page.payload_offset, "OpusHead", 8) != 0) {
        result = fail("first packet must be OpusHead");
        break;
      }
      const int channels = data[page.payload_offset + 9];
      const uint32_t rate = read_le32(data + page.payload_offset + 12);
      if (channels != 1 || rate != 16000) {
        printf("FAIL OpusHead channels=%d rate=%u\n", channels, rate);
        result = 1;
        break;
      }
    } else if (index == 1) {
      if (page.header_type != 0x00 || memcmp(data + page.payload_offset, "OpusTags", 8) != 0) {
        result = fail("second page must be OpusTags with no flags");
        break;
      }
    } else {
      const size_t frame_index = index - 2;
      const uint8_t expected_type = (frame_index + 1 == frame_count) ? 0x04 : 0x00;
      if (page.header_type != expected_type) {
        printf("FAIL data page %zu header type 0x%02x expected 0x%02x\n", frame_index, page.header_type,
               expected_type);
        result = 1;
        break;
      }
      if (page.payload_length != OGG_OPUS_FRAME_BYTES) {
        printf("FAIL data page %zu payload %zu\n", frame_index, page.payload_length);
        result = 1;
        break;
      }
      if (page.granule != (uint64_t)(frame_index + 1) * OGG_OPUS_GRANULE_PER_PACKET) {
        printf("FAIL data page %zu granule %llu\n", frame_index, (unsigned long long)page.granule);
        result = 1;
        break;
      }
    }
    offset += page.length;
  }
  free(scratch);

  if (result == 0) {
    printf("ok   wrap: %zu frames -> %zu pages, BOS/EOS, granules and checksums all match\n", frame_count,
           page_count);
  }

  return result;
}

static int read_file(const char *path, uint8_t **out, size_t *out_size) {
  FILE *file = fopen(path, "rb");
  if (!file) {
    printf("FAIL cannot open %s\n", path);

    return 1;
  }
  if (fseek(file, 0, SEEK_END) != 0) {
    fclose(file);

    return fail("cannot seek");
  }
  const long size = ftell(file);
  if (size <= 0 || fseek(file, 0, SEEK_SET) != 0) {
    fclose(file);

    return fail("cannot size file");
  }
  uint8_t *buffer = malloc((size_t)size);
  if (!buffer) {
    fclose(file);

    return fail("out of memory");
  }
  if (fread(buffer, 1, (size_t)size, file) != (size_t)size) {
    fclose(file);
    free(buffer);

    return fail("short read");
  }
  fclose(file);
  *out = buffer;
  *out_size = (size_t)size;

  return 0;
}

int main(int argc, char **argv) {
  if (argc < 3) {
    printf("usage: %s <real.ogg> <wrapped-out.ogg>\n", argv[0]);

    return 2;
  }

  uint8_t *real = NULL;
  size_t real_size = 0;
  if (read_file(argv[1], &real, &real_size) != 0) {
    return 1;
  }
  const int crc_result = check_real_file(real, real_size);
  free(real);
  if (crc_result != 0) {
    return 1;
  }

  const size_t frame_count = 100; /* 2 s at 20 ms per packet */
  const size_t frame_bytes = frame_count * OGG_OPUS_FRAME_BYTES;
  uint8_t *frames = malloc(frame_bytes);
  if (!frames) {
    return fail("out of memory");
  }
  /* Deterministic but non-repeating payloads, so a mis-ordered write shows up. */
  for (size_t i = 0; i < frame_count; i++) {
    for (size_t b = 0; b < OGG_OPUS_FRAME_BYTES; b++) {
      frames[i * OGG_OPUS_FRAME_BYTES + b] = (uint8_t)((i * 31u) + (b * 7u) + 11u);
    }
  }

  uint8_t *wrapped = NULL;
  size_t wrapped_size = 0;
  if (OggOpusWrapFrames(frames, frame_bytes, 0x12345678u, &wrapped, &wrapped_size) != 0 || wrapped == NULL) {
    free(frames);

    return fail("OggOpusWrapFrames rejected a valid input");
  }
  const int wrap_result = check_wrapped_file(wrapped, wrapped_size, frame_count);

  FILE *out = fopen(argv[2], "wb");
  if (!out) {
    OggOpusFree(wrapped);
    free(frames);

    return fail("cannot open output file");
  }
  if (fwrite(wrapped, 1, wrapped_size, out) != wrapped_size) {
    fclose(out);
    OggOpusFree(wrapped);
    free(frames);

    return fail("cannot write output file");
  }
  fclose(out);
  OggOpusFree(wrapped);

  if (wrap_result != 0) {
    free(frames);

    return 1;
  }

  /* A truncated BLE stream is a real failure mode: uploading a partial packet
   * produces an undecodable file, so it must be rejected rather than padded. */
  uint8_t *rejected = NULL;
  size_t rejected_size = 0;
  if (OggOpusWrapFrames(frames, frame_bytes - 1, 1u, &rejected, &rejected_size) != -1 || rejected != NULL) {
    free(frames);

    return fail("a partial packet must be rejected");
  }
  if (OggOpusWrapFrames(frames, 0, 1u, &rejected, &rejected_size) != -1 || rejected != NULL) {
    free(frames);

    return fail("empty input must be rejected");
  }
  if (OggOpusWrapFrames(NULL, 40, 1u, &rejected, &rejected_size) != -1) {
    free(frames);

    return fail("null input must be rejected");
  }
  OggOpusFree(NULL);
  free(frames);
  printf("ok   reject: partial packet, empty and NULL input are all refused\n");

  /* One packet is a valid recording (start and stop immediately). */
  uint8_t single[OGG_OPUS_FRAME_BYTES] = {0};
  if (OggOpusWrapFrames(single, sizeof(single), 7u, &wrapped, &wrapped_size) != 0 || wrapped == NULL) {
    return fail("a single packet must be accepted");
  }
  const int single_result = check_wrapped_file(wrapped, wrapped_size, 1);
  OggOpusFree(wrapped);
  if (single_result != 0) {
    return 1;
  }

  return wrap_result == 0 ? 0 : 1;
}
