package com.weknora.pnote

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.Random

/**
 * The card streams raw 40-byte Opus packets (16 kHz mono), not an Ogg file.
 * Paraformer accepts Ogg/Opus, so wrap those packets in a minimal Ogg Opus
 * container. This keeps the original compressed size and avoids decoding a
 * long recording to PCM.
 */
object OpusOgg {
  private const val FRAME_BYTES = 40
  private const val GRANULE_PER_PACKET = 960L // 20 ms at Opus' 48 kHz clock

  fun convert(input: File, output: File): Boolean {
    return try {
      val raw = input.readBytes()
      // A partial packet means the BLE stream ended mid-frame. Uploading a
      // truncated Opus packet would produce an undecodable file.
      if (raw.isEmpty() || raw.size % FRAME_BYTES != 0) {
        return false
      }
      val count = raw.size / FRAME_BYTES
      val serial = Random().nextInt()
      var sequence = 0
      FileOutputStream(output).use { out ->
        writePage(out, opusHead(), 0, 2, serial, sequence++)
        writePage(out, opusTags(), 0, 0, serial, sequence++)
        var granule = 0L
        for (index in 0 until count) {
          val start = index * FRAME_BYTES
          val end = minOf(start + FRAME_BYTES, raw.size)
          granule += GRANULE_PER_PACKET
          val type = if (index == count - 1) 4 else 0
          writePage(out, raw.copyOfRange(start, end), granule, type, serial, sequence++)
        }
      }
      true
    } catch (_: Exception) {
      output.delete()
      false
    }
  }

  private fun opusHead(): ByteArray {
    val out = ByteArrayOutputStream()
    out.write("OpusHead".toByteArray(Charsets.US_ASCII))
    out.write(1) // version
    out.write(1) // channels
    out.write(0); out.write(0) // pre-skip
    writeLE32(out, 16000)
    out.write(0); out.write(0) // output gain
    out.write(0) // channel mapping family
    return out.toByteArray()
  }

  private fun opusTags(): ByteArray {
    val vendor = "WeKnora".toByteArray(Charsets.US_ASCII)
    val out = ByteArrayOutputStream()
    out.write("OpusTags".toByteArray(Charsets.US_ASCII))
    writeLE32(out, vendor.size)
    out.write(vendor)
    writeLE32(out, 0) // user comments
    return out.toByteArray()
  }

  private fun writePage(
    out: FileOutputStream,
    packet: ByteArray,
    granule: Long,
    headerType: Int,
    serial: Int,
    sequence: Int,
  ) {
    require(packet.size <= 255)
    val page = ByteArrayOutputStream()
    page.write("OggS".toByteArray(Charsets.US_ASCII))
    page.write(0) // stream structure version
    page.write(headerType)
    writeLE64(page, granule)
    writeLE32(page, serial)
    writeLE32(page, sequence)
    writeLE32(page, 0) // checksum placeholder
    page.write(1) // one segment
    page.write(packet.size)
    page.write(packet)
    val bytes = page.toByteArray()
    putLE32(bytes, 22, oggCrc(bytes))
    out.write(bytes)
  }

  private fun writeLE32(out: ByteArrayOutputStream, value: Int) {
    out.write(value and 0xff)
    out.write((value ushr 8) and 0xff)
    out.write((value ushr 16) and 0xff)
    out.write((value ushr 24) and 0xff)
  }

  private fun writeLE64(out: ByteArrayOutputStream, value: Long) {
    for (shift in 0 until 64 step 8) {
      out.write(((value ushr shift) and 0xff).toInt())
    }
  }

  private fun putLE32(data: ByteArray, offset: Int, value: Int) {
    data[offset] = (value and 0xff).toByte()
    data[offset + 1] = ((value ushr 8) and 0xff).toByte()
    data[offset + 2] = ((value ushr 16) and 0xff).toByte()
    data[offset + 3] = ((value ushr 24) and 0xff).toByte()
  }

  private val crcTable = IntArray(256) { index ->
    var value = index shl 24
    repeat(8) {
      value = if (value and 0x80000000.toInt() != 0) {
        (value shl 1) xor 0x04c11db7
      } else {
        value shl 1
      }
    }
    value
  }

  private fun oggCrc(data: ByteArray): Int {
    var crc = 0
    for (byte in data) {
      val index = ((crc ushr 24) xor (byte.toInt() and 0xff)) and 0xff
      crc = (crc shl 8) xor crcTable[index]
    }
    return crc
  }
}
