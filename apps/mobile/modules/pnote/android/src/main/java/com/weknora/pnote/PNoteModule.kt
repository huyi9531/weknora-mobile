package com.weknora.pnote

import android.bluetooth.BluetoothManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.WindowManager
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
  private var connectedAddress: String? = null
  private var output: FileOutputStream? = null
  private var transferName: String? = null
  private var transferPath: String? = null
  private var transferBytes = 0L
  private var transferTotal = 0L
  private var lastTransferPath: String? = null
  private var lastTransferFormat: String = "unknown"
  private var lastProgressAt = 0L
  private var lastProgressBytes = 0L
  // TEMP DIAGNOSTIC (remove before shipping): answers why a transfer can stall at 0 bytes.
  private var traceSeq = 0
  private var traceStartedAt = 0L
  private var traceChunks = 0
  private var traceBucket = -1
  private val traceTag = "PNoteTrace"
  private val idleHandler by lazy { Handler(Looper.getMainLooper()) }
  private val idleDisconnect = Runnable {
    cancelTransfer("connection closed", notify = false)
    runCatching { PNote.closeConnect() }
    connectedAddress = null
  }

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
      connectedAddress = address
      PNote.connectDevice(name, address)
    }

    Function("closeConnect") {
      idleHandler.removeCallbacks(idleDisconnect)
      cancelTransfer("connection closed", notify = false)
      PNote.closeConnect()
      connectedAddress = null
    }

    Function("scheduleIdleDisconnect") { delayMs: Double ->
      idleHandler.removeCallbacks(idleDisconnect)
      idleHandler.postDelayed(idleDisconnect, delayMs.toLong().coerceAtLeast(0))
    }

    Function("cancelIdleDisconnect") {
      idleHandler.removeCallbacks(idleDisconnect)
    }

    Function("isDeviceConnected") {
      PNote.isDeviceConnected()
    }

    /**
     * Adapter state for the JS gate. Unknown answers true: no adapter at all, or
     * BLUETOOTH_CONNECT not granted yet (isEnabled() needs it on API 31+). A
     * state we cannot trust must never block a card that would otherwise work.
     */
    Function("isBluetoothEnabled") {
      val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
      try {
        manager?.adapter?.isEnabled ?: true
      } catch (_: SecurityException) {
        true
      }
    }

    Function("getRecordFileList") {
      PNote.getRecordFileList()
    }

    Function("startTransfer") { name: String, totalBytes: Double, offset: Double ->
      startTransfer(name, totalBytes.toLong(), offset.toLong())
    }

    Function("startTransferRange") { name: String, totalBytes: Double, offset: Double, end: Double ->
      startTransfer(name, totalBytes.toLong(), offset.toLong(), end.toLong())
    }

    Function("getLastTransfer") {
      mapOf("path" to lastTransferPath, "format" to lastTransferFormat)
    }

    Function("stopTransfer") { name: String ->
      try {
        PNote.stopGetFile(name)
      } catch (error: Exception) {
        Log.w(traceTag, "stop-get-file-failed: ${error.javaClass.simpleName}")
      }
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

    Function("getDeviceVersion") {
      PNote.getDeviceVersion()
    }

    Function("getDeviceGain") {
      PNote.getDeviceGain()
    }

    Function("setDeviceGain") { gain: Int ->
      PNote.setDeviceGain(gain)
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

    Function("startRecordingSync") { recordingId: String, baseUrl: String, token: String ->
      // false = the platform refused (Android 12+ background start). JS keeps
      // polling and replays the job on the next foreground; never throw here.
      RecordingSyncService.start(context, recordingId, baseUrl, token)
    }

    Function("stopRecordingSync") {
      RecordingSyncService.stop(context)
    }

    Function("setKeepScreenOn") { keepOn: Boolean ->
      val activity = appContext.currentActivity

      if (activity != null) {
        activity.runOnUiThread {
          runCatching {
            if (keepOn) {
              activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
              activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
          }
        }
      }
    }

    OnDestroy {
      idleHandler.removeCallbacks(idleDisconnect)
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
  private fun startTransfer(name: String, totalBytes: Long, offset: Long = 0, end: Long? = null): String {
    ensureInitialized()
    // A leftover stream from an abandoned transfer must be dropped silently: it
    // is not an error of the transfer that is starting now.
    cancelTransfer("previous transfer replaced", notify = false)

    val root = File(context.filesDir, "pnote").apply { mkdirs() }
    val directory = File(root, safeNamespace(connectedAddress)).apply { mkdirs() }
    val safeName = name.replace('\\', '_').replace('/', '_').replace("..", "_").ifBlank { "recording.opus" }
    val file = File(directory, safeName)
    val resumeOffset = if (offset > 0 && file.exists() && file.length() == offset) offset else 0

    output = FileOutputStream(file, resumeOffset > 0)
    transferName = name
    transferPath = file.absolutePath
    transferBytes = resumeOffset
    transferTotal = totalBytes

    lastProgressAt = 0
    lastProgressBytes = resumeOffset
    traceSeq += 1
    traceStartedAt = SystemClock.elapsedRealtime()
    traceChunks = 0
    Log.d(
      traceTag,
      "start #$traceSeq name=$name total=$totalBytes offset=$offset end=$end resume=$resumeOffset path=${file.absolutePath}",
    )
    if (end != null && end > resumeOffset) {
      PNote.startGetFileByFromToEnd(name, resumeOffset.toInt(), end.toInt())
    } else {
      PNote.startGetFile(name, resumeOffset.toInt())
    }

    return file.absolutePath
  }

  private fun safeNamespace(address: String?): String {
    val normalized = address?.trim()?.lowercase()?.replace(Regex("[^a-z0-9]+"), "-")?.trim('-') ?: ""

    return normalized.ifBlank { "default" }
  }

  @Synchronized
  private fun writeChunk(data: ByteArray) {
    val stream = output ?: return

    if (traceChunks == 0) {
      Log.d(
        traceTag,
        "first-byte #$traceSeq after ${SystemClock.elapsedRealtime() - traceStartedAt}ms chunk=${data.size}",
      )
    }
    traceChunks += 1
    stream.write(data)
    transferBytes += data.size
    val name = transferName
    val bytes = transferBytes
    val total = transferTotal
    val now = SystemClock.elapsedRealtime()

    if (total > 0) {
      val bucket = minOf(10, (bytes * 10 / total).toInt())

      if (bucket > traceBucket) {
        traceBucket = bucket
        Log.d(
          traceTag,
          "progress #$traceSeq name=$name pct=${bucket * 10}% bytes=$bytes/$total elapsedMs=${now - traceStartedAt}",
        )
      }
    }

    // At most one event per second or per 1% of the file. The old 100 ms
    // throttle fired thousands of bridge events and React re-renders for a
    // multi-minute BLE transfer.
    val step = maxOf(4096L, total / 100)

    if (now - lastProgressAt < 1000 && bytes - lastProgressBytes < step && bytes < total) {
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
    Log.d(
      traceTag,
      "finish #$traceSeq success=$success msg=$message bytes=$transferBytes chunks=$traceChunks after ${SystemClock.elapsedRealtime() - traceStartedAt}ms",
    )
    val name = transferName ?: return
    val rawPath = transferPath
    val bytes = transferBytes
    if (!success || rawPath == null) {
      failTransfer(name, message ?: "transfer failed", rawPath)

      return
    }

    val raw = File(rawPath)
    val rawBytes = raw.length()
    val ogg = File(raw.parentFile, raw.nameWithoutExtension + ".ogg")
    val convertStartedAt = SystemClock.elapsedRealtime()
    val converted = OpusOgg.convert(raw, ogg)
    val convertMs = SystemClock.elapsedRealtime() - convertStartedAt

    Log.d(
      traceTag,
      "convert #$traceSeq name=$name raw=$rawBytes ogg=${if (converted) ogg.length() else -1L} convertMs=$convertMs ok=$converted",
    )
    if (!converted) {
      Log.w(traceTag, "convert-failed #$traceSeq name=$name raw=$rawBytes")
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
  private fun cancelTransfer(message: String, notify: Boolean = true) {
    Log.d(traceTag, "cancel #$traceSeq msg=$message bytes=$transferBytes chunks=$traceChunks notify=$notify")
    val name = transferName
    val rawPath = transferPath
    closeOutput()
    rawPath?.let { File(it).delete() }
    if (notify && name != null) {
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
          Log.d(traceTag, "device cmd5 record_file_state=${payload?.optInt("record_file_state", -1)} raw=${data.take(120)}")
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
    } catch (error: Exception) {
      // A malformed vendor event is still forwarded raw to JS.
      Log.w(traceTag, "event-parse-failed: ${error.javaClass.simpleName}")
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
