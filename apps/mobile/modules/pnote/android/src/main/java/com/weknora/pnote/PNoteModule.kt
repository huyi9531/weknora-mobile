package com.weknora.pnote

import android.content.Context
import android.os.SystemClock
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
  private var lastProgressAt = 0L
  private var lastProgressBytes = 0L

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
      cancelTransfer("transfer cancelled")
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

    Function("startRecord") {
      PNote.startRecord()
    }

    Function("pauseRecord") {
      PNote.pauseRecord()
    }

    Function("continueRecord") {
      PNote.continueRecord()
    }

    Function("stopRecord") {
      PNote.stopRecord()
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
      cancelTransfer("module destroyed")
    }
  }

  @Synchronized
  private fun ensureInitialized() {
    if (initialized) {
      return
    }
    PNote.init(context, this)
    PNote.setShowLog(false)
    initialized = true
  }

  @Synchronized
  private fun startTransfer(name: String, totalBytes: Long): String {
    ensureInitialized()
    cancelTransfer("previous transfer replaced")

    val directory = File(context.filesDir, "pnote").apply { mkdirs() }
    val safeName = name.replace('\\', '_').replace('/', '_').replace("..", "_").ifBlank { "recording.opus" }
    val file = File(directory, safeName)
    output = FileOutputStream(file, false)
    transferName = name
    transferPath = file.absolutePath
    transferBytes = 0
    transferTotal = totalBytes

    lastProgressAt = 0
    lastProgressBytes = 0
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
    val now = SystemClock.elapsedRealtime()
    val step = maxOf(1024L, total / 100)

    if (now - lastProgressAt < 100 && bytes - lastProgressBytes < step && bytes < total) {
      return
    }
    lastProgressAt = now
    lastProgressBytes = bytes

    appContext.mainQueue.launch {
      sendEvent("onTransferProgress", mapOf("name" to name, "bytes" to bytes.toDouble(), "total" to total.toDouble()))
    }
  }

  @Synchronized
  private fun finishTransfer(success: Boolean, message: String? = null) {
    val name = transferName ?: return
    val rawPath = transferPath
    val bytes = transferBytes
    if (!success || rawPath == null) {
      failTransfer(name, message ?: "transfer failed", rawPath)

      return
    }

    val raw = File(rawPath)
    val ogg = File(raw.parentFile, raw.nameWithoutExtension + ".ogg")
    val converted = OpusOgg.convert(raw, ogg)
    if (!converted) {
      failTransfer(name, "无法封装录音文件", rawPath)

      return
    }

    raw.delete()
    lastTransferPath = ogg.absolutePath
    lastTransferFormat = "ogg"
    closeOutput()
    appContext.mainQueue.launch {
      sendEvent(
        "onTransferComplete",
        mapOf("name" to name, "path" to ogg.absolutePath, "bytes" to bytes.toDouble(), "format" to "ogg")
      )
    }
  }

  private fun failTransfer(name: String, message: String, rawPath: String?) {
    closeOutput()
    rawPath?.let { File(it).delete() }
    appContext.mainQueue.launch {
      sendEvent("onTransferError", mapOf("name" to name, "message" to message))
    }
  }

  @Synchronized
  private fun cancelTransfer(message: String) {
    val name = transferName
    val rawPath = transferPath
    closeOutput()
    rawPath?.let { File(it).delete() }
    if (name != null) {
      appContext.mainQueue.launch {
        sendEvent("onTransferError", mapOf("name" to name, "message" to message))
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

  override fun onDeviceDataEvent(data: String) {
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
    writeChunk(data)
  }
}
