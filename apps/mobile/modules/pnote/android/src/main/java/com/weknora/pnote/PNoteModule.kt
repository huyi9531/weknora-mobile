package com.weknora.pnote

import android.content.Context
import android.util.Log
import com.wind.pnote.ui.DeviceDataListener
import com.wind.pnote.ui.PNote
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * Thin bridge over the vendor AAR. File chunks stay in native code and are
 * written directly to disk; JS only gets progress and the final path.
 */
class PNoteModule : Module(), DeviceDataListener {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context is not available" }.applicationContext

  private var initialized = false
  private var output: FileOutputStream? = null
  private var transferName: String? = null
  private var transferPath: String? = null
  private var transferBytes = 0L
  private var transferTotal = 0L
  private var lastTransferPath: String? = null
  private var lastTransferFormat: String = "unknown"

  override fun definition() = ModuleDefinition {
    Name("PNote")
    Events("onDeviceEvent", "onTransferProgress", "onTransferComplete", "onTransferError")

    Function("initialize") {
      ensureInitialized()
    }

    Function("startSearch") {
      ensureInitialized()
      PNote.startSearch()
    }

    Function("stopSearch") {
      PNote.stopSearch()
    }

    Function("connectDevice") { name: String, address: String ->
      ensureInitialized()
      PNote.connectDevice(name, address)
    }

    Function("closeConnect") {
      PNote.closeConnect()
    }

    Function("isDeviceConnected") {
      PNote.isDeviceConnected()
    }

    Function("getRecordFileList") {
      PNote.getRecordFileList()
    }

    Function("startTransfer") { name: String, totalBytes: Double ->
      startTransfer(name, totalBytes.toLong())
    }

    Function("getLastTransfer") {
      mapOf("path" to lastTransferPath, "format" to lastTransferFormat)
    }

    Function("stopTransfer") { name: String ->
      PNote.stopGetFile(name)
      closeOutput()
    }

    Function("deleteFile") { name: String ->
      PNote.deleteReordFile(name)
    }

    Function("deleteAllFiles") {
      PNote.deleteAllReordFile()
    }

    Function("getBattery") {
      PNote.getCBC()
    }

    Function("getSn") {
      PNote.getSn()
    }

    Function("getCapacity") {
      PNote.getDeviceCapacity()
    }

    Function("getRecordState") {
      PNote.getRecordState()
    }

    Function("getRecordingFileName") {
      PNote.getFileNameOnlyRecording()
    }

    Function("getRecordingTime") {
      PNote.getTimeOnlyRecording()
    }

    Function("syncTime") {
      PNote.syncTime()
    }

    Function("sendAppShowState") { state: Int ->
      PNote.sendAppShowState(state)
    }

    OnDestroy {
      closeOutput()
    }
  }

  @Synchronized
  private fun ensureInitialized() {
    if (initialized) {
      return
    }
    PNote.init(context, this)
    PNote.setShowLog(true)
    initialized = true
  }

  @Synchronized
  private fun startTransfer(name: String, totalBytes: Long): String {
    ensureInitialized()
    closeOutput()

    val directory = File(context.filesDir, "pnote").apply { mkdirs() }
    val safeName = name.replace('\\', '_').replace('/', '_').ifBlank { "recording.opus" }
    val file = File(directory, safeName)
    output = FileOutputStream(file, false)
    transferName = name
    transferPath = file.absolutePath
    transferBytes = 0
    transferTotal = totalBytes

    Log.i("PNoteBridge", "startTransfer name=$name total=$totalBytes")
    PNote.startGetFile(name, 0)
    return file.absolutePath
  }

  @Synchronized
  private fun writeChunk(data: ByteArray) {
    val stream = output ?: return
    stream.write(data)
    transferBytes += data.size
    val name = transferName
    val bytes = transferBytes
    val total = transferTotal

    appContext.mainQueue.launch {
      sendEvent("onTransferProgress", mapOf("name" to name, "bytes" to bytes.toDouble(), "total" to total.toDouble()))
    }
  }

  @Synchronized
  private fun finishTransfer(success: Boolean, message: String? = null) {
    val name = transferName
    val rawPath = transferPath
    val bytes = transferBytes
    closeOutput()

    if (success && rawPath != null) {
      val raw = File(rawPath)
      val ogg = File(raw.parentFile, raw.nameWithoutExtension + ".ogg")
      val converted = OpusOgg.convert(raw, ogg)
      val finalPath = if (converted) ogg.absolutePath else rawPath
      val format = if (converted) "ogg" else readFormat(rawPath)
      if (converted) {
        raw.delete()
      }
      lastTransferPath = finalPath
      lastTransferFormat = format
      Log.i("PNoteBridge", "finish path=$finalPath bytes=$bytes format=$format")
      appContext.mainQueue.launch {
        sendEvent(
          "onTransferComplete",
          mapOf("name" to name, "path" to finalPath, "bytes" to bytes.toDouble(), "format" to format)
        )
      }
    } else {
      appContext.mainQueue.launch {
        sendEvent("onTransferError", mapOf("name" to name, "message" to (message ?: "transfer failed")))
      }
    }
  }

  @Synchronized
  private fun closeOutput() {
    try {
      output?.flush()
      output?.close()
    } catch (_: Exception) {
      // The file is best-effort; the transfer error is reported separately.
    }
    output = null
    transferName = null
    transferPath = null
    transferBytes = 0
    transferTotal = 0
  }

  private fun readFormat(path: String): String {
    return try {
      val header = ByteArray(16)
      File(path).inputStream().use { it.read(header) }
      Log.i("PNoteBridge", "header=" + header.joinToString(" ") { "%02x".format(it) })
      if (header[0] == 'O'.code.toByte() && header[1] == 'g'.code.toByte() &&
        header[2] == 'g'.code.toByte() && header[3] == 'S'.code.toByte()
      ) {
        "ogg"
      } else {
        "unknown"
      }
    } catch (_: Exception) {
      "unknown"
    }
  }

  override fun onDeviceDataEvent(data: String) {
    Log.i("PNoteBridge", "event=$data")

    // Handle the terminal transfer event before forwarding it. Conversion to
    // Ogg happens synchronously here, so a listener that asks for the final
    // path while handling the raw event sees the converted file, not the
    // temporary .opus stream.
    try {
      val event = JSONObject(data)
      when (event.optString("cmd")) {
        "5" -> {
          val payload = event.optJSONObject("data")
          when (payload?.optInt("record_file_state", -1)) {
            0 -> finishTransfer(true)
            1, 2, 3 -> finishTransfer(false, "record_file_state=${payload.optInt("record_file_state")}")
            else -> Unit
          }
        }
        "8" -> {
          // The physical record button is a request; the device only starts
          // after the app acknowledges it.
          when (event.optJSONObject("data")?.optInt("event", -1)) {
            1 -> PNote.startBtnBackRecord()
            3 -> PNote.stopBtnBackRecord()
            5 -> PNote.pauseBtnBackRecord()
            7 -> PNote.continueBtnBackRecord()
            else -> Unit
          }
        }
      }
    } catch (_: Exception) {
      // A malformed vendor event is still forwarded raw to JS.
    }

    appContext.mainQueue.launch {
      sendEvent("onDeviceEvent", mapOf("raw" to data))
    }
  }

  override fun onDeviceRecordData(data: ByteArray) {
    // Live BLE audio is intentionally not used in this file-sync flow.
  }

  override fun onDeviceFileData(data: ByteArray) {
    Log.i("PNoteBridge", "file chunk=${data.size}")
    writeChunk(data)
  }
}
