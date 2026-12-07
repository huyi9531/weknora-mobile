/*
 * Minimal Ogg Opus container writer for the PNote recording card.
 *
 * The card streams raw 40-byte Opus packets (16 kHz mono) instead of a file
 * with a container, and the ASR endpoint only accepts Ogg/Opus. Wrapping the
 * packets keeps them compressed, so a long recording never has to be decoded to
 * PCM. This mirrors the Android implementation in
 * `apps/mobile/modules/pnote/android/src/main/java/com/weknora/pnote/OpusOgg.kt`;
 * both platforms must produce the same container so the server sees one format.
 *
 * Written in C on purpose: it is the only part of the iOS bridge with pure
 * logic, so it can be compiled and verified on Windows (gcc + ffprobe) without
 * a Mac or a CI run.
 */
#ifndef PNOTE_OGG_OPUS_H
#define PNOTE_OGG_OPUS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OGG_OPUS_FRAME_BYTES 40
/* 20 ms at Opus' fixed 48 kHz clock, which is what granules are measured in. */
#define OGG_OPUS_GRANULE_PER_PACKET 960

/*
 * Wraps `frames` (a whole number of OGG_OPUS_FRAME_BYTES packets) into a single
 * Ogg Opus stream.
 *
 * On success returns 0 and hands back a malloc'd buffer in *out_bytes with its
 * length in *out_len; release it with OggOpusFree. Returns -1 when the input is
 * empty, its length is not a whole number of packets (the BLE stream ended
 * mid-frame, which would yield an undecodable file), an argument is NULL, or
 * allocation fails.
 */
int OggOpusWrapFrames(const uint8_t *frames, size_t frames_len, uint32_t serial,
                      uint8_t **out_bytes, size_t *out_len);

void OggOpusFree(void *ptr);

#ifdef __cplusplus
}
#endif

#endif /* PNOTE_OGG_OPUS_H */
