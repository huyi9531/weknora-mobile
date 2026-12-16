package com.weknora.pnote

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.Random

/**
 * The card streams raw 40-byte Opus packets (16 kHz mono), not an Ogg file.
 * Paraformer accepts Ogg/Opus, so wrap those packets in a minimal Ogg Opus
 * container. This keeps the original compressed size and avoids decoding a
 * long recording to PCM.
 *
 * Reading/writing is streamed with fixed-size buffers: a multi-hour recording
 * is hundreds of thousands of packets, and loading the whole raw file plus one
 * page object per packet into memory was enough to pressure the app on long
 * recordings.
 */
object OpusOgg {
  private const val FRAME_BYTES = 40
  private const val GRANULE_PER_PACKET = 960L // 20 ms at Opus' 48 kHz clock
  private const val PAGE_PREFIX_BYTES = 28 // 27-byte fixed header + 1 lacing byte
  private const val BUFFER_BYTES = 64 * 1024

  fun convert(input: File, output: File): Boolean {
    return try {
      val length = input.length()
      // A partial packet means the BLE stream ended mid-frame. Uploading a
      // truncated Opus packet would produce an undecodable file.
      if (length <= 0 || length % FRAME_BYTES != 0L) {
        return false
      }
      val count = (length / FRAME_BYTES).toInt()
      val serial = Random().nextInt()
      var sequence = 0
      val frame = ByteArray(FRAME_BYTES)
      val page = ByteArray(PAGE_PREFIX_BYTES + FRAME_BYTES)

      BufferedInputStream(FileInputStream(input), BUFFER_BYTES).use { source ->
        BufferedOutputStream(FileOutputStream(output), BUFFER_BYTES).use { sink ->
          writePacketPage(sink, opusHead(), 0L, 2, serial, sequence++)
          writePacketPage(sink, opusTags(), 0L, 0, serial, sequence++)
          var granule = 0L
          for (index in 0 until count) {
            readFrame(source, frame)
            granule += GRANULE_PER_PACKET
            val type = if (index == count - 1) 4 else 0
            writeFramePage(sink, page, frame, granule, type, serial, sequence++)
          }
        }
      }
      true
    } catch (_: Exception) {
      output.delete()
      false
    }
  }

  private fun readFrame(source: BufferedInputStream, frame: ByteArray) {
    var read = 0
    while (read < frame.size) {
      val count = source.read(frame, read, frame.size - read)
      if (count < 0) {
        throw EOFException("truncated opus stream")
      }
      read += count
    }
  }

  private fun writePacketPage(
    out: BufferedOutputStream,
    packet: ByteArray,
    granule: Long,
    headerType: Int,
    serial: Int,
    sequence: Int,
  ) {
    val page = ByteArray(PAGE_PREFIX_BYTES + packet.size)
    fillPageHeader(page, headerType, granule, serial, sequence, packet.size)
    System.arraycopy(packet, 0, page, PAGE_PREFIX_BYTES, packet.size)
    writePage(out, page, page.size)
  }

  private fun writeFramePage(
    out: BufferedOutputStream,
    page: ByteArray,
    frame: ByteArray,
    granule: Long,
    headerType: Int,
    serial: Int,
    sequence: Int,
  ) {
    fillPageHeader(page, headerType, granule, serial, sequence, FRAME_BYTES)
    System.arraycopy(frame, 0, page, PAGE_PREFIX_BYTES, FRAME_BYTES)
    writePage(out, page, page.size)
  }

  private fun fillPageHeader(
    page: ByteArray,
    headerType: Int,
    granule: Long,
    serial: Int,
    sequence: Int,
    packetSize: Int,
  ) {
    page[0] = 'O'.code.toByte()
    page[1] = 'g'.code.toByte()
    page[2] = 'g'.code.toByte()
    page[3] = 'S'.code.toByte()
    page[4] = 0 // stream structure version
    page[5] = headerType.toByte()
    putLE64(page, 6, granule)
    putLE32(page, 14, serial)
    putLE32(page, 18, sequence)
    putLE32(page, 22, 0) // checksum placeholder
    page[26] = 1 // one segment
    page[27] = packetSize.toByte()
  }

  private fun writePage(out: BufferedOutputStream, page: ByteArray, length: Int) {
    putLE32(page, 22, oggCrc(page, length))
    out.write(page, 0, length)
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
    val vendor = "Guohe".toByteArray(Charsets.US_ASCII)
    val out = ByteArrayOutputStream()
    out.write("OpusTags".toByteArray(Charsets.US_ASCII))
    writeLE32(out, vendor.size)
    out.write(vendor)
    writeLE32(out, 0) // user comments
    return out.toByteArray()
  }

  private fun writeLE32(out: ByteArrayOutputStream, value: Int) {
    out.write(value and 0xff)
    out.write((value ushr 8) and 0xff)
    out.write((value ushr 16) and 0xff)
    out.write((value ushr 24) and 0xff)
  }

  private fun putLE32(data: ByteArray, offset: Int, value: Int) {
    data[offset] = (value and 0xff).toByte()
    data[offset + 1] = ((value ushr 8) and 0xff).toByte()
    data[offset + 2] = ((value ushr 16) and 0xff).toByte()
    data[offset + 3] = ((value ushr 24) and 0xff).toByte()
  }

  private fun putLE64(data: ByteArray, offset: Int, value: Long) {
    for (shift in 0 until 64 step 8) {
      data[offset + (shift / 8)] = ((value ushr shift) and 0xff).toByte()
    }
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

  private fun oggCrc(data: ByteArray, length: Int): Int {
    var crc = 0
    for (index in 0 until length) {
      val byte = data[index].toInt() and 0xff
      val tableIndex = ((crc ushr 24) xor byte) and 0xff
      crc = (crc shl 8) xor crcTable[tableIndex]
    }
    return crc
  }
}
