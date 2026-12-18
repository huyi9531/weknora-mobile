import ExpoModulesCore
import Foundation
import UIKit
// The vendor SDK's Objective-C header, exposed as a clang module by
// libs/module.modulemap (a bridging header is illegal in framework targets).
import PNoteSDK

/// The vendor SDK holds its delegate weakly, so the module owns a strong one and
/// funnels every callback through a single object.
private final class PNoteBridgeDelegate: NSObject, WindBleDelegate {
  weak var module: PNoteModule?

  func deviceDataEvent(_ data: String) {
    module?.handleDeviceData(data)
  }

  // Swift's Objective-C importer drops the trailing `Data` from the selector,
  // so the protocol requirement is spelled `deviceRecord(_:)`.
  func deviceRecord(_ recordData: Data) {
    // Live BLE audio is intentionally unused: this flow syncs finished files
    // from the card and lets the server do the transcription.
  }

  func deviceFileData(_ fileData: Data) {
    module?.appendFileChunk(fileData)
  }

  func logInfo(_ log: String) {
    // The vendor trace stays off (`setShowLog(false)`); it is chatty enough to
    // drown the Metro log and carries nothing the JS layer acts on.
  }
}

/// Mirror of the Android module's `getLastTransfer` payload.
struct PNoteTransferInfo: Record {
  @Field var path: String? = nil
  @Field var format: String = "unknown"
}

public final class PNoteModule: Module {
  private let bridge = PNoteBridgeDelegate()
  private let lock = NSLock()

  private var initialized = false
  private var connectedAddress: String?
  private var idleGeneration = 0

  /// Transfer state. The card streams raw 40-byte Opus packets, so the Ogg
  /// container is assembled once the vendor SDK reports completion
  /// (`cmd:5 record_file_state:0`). An hour of audio is roughly 7 MB, which is
  /// cheaper to hold in memory than to write and rewrite on a phone.
  private var transferName: String?
  private var transferTargetPath: String?
  private var transferTotal: Double = 0
  private var transferBytes = 0
  private var transferChunks = Data()
  private var lastProgressAt = Date.distantPast
  private var lastProgressBytes = 0

  private var lastTransferPath: String?
  private var lastTransferFormat = "unknown"

  public func definition() -> ModuleDefinition {
    Name("PNote")
    Events("onDeviceEvent", "onTransferProgress", "onTransferComplete", "onTransferError")

    OnCreate {
      self.bridge.module = self
    }

    Function("initialize") { () -> Void in
      self.ensureInitialized()
    }

    Function("startSearch") { () -> Void in
      self.ensureInitialized()
      self.node.startSearch()
    }

    Function("stopSearch") { () -> Void in
      self.node.stopSearch()
    }

    Function("connectDevice") { (name: String, address: String) -> Void in
      self.ensureInitialized()
      self.lock.lock()
      self.connectedAddress = address
      self.lock.unlock()
      self.node.connectDeviceAndAddress(name, address)
    }

    Function("closeConnect") { () -> Void in
      self.cancelIdleDisconnect()
      self.cancelTransfer(message: "connection closed", notify: false)
      self.node.closeConnect()
      self.lock.lock()
      self.connectedAddress = nil
      self.lock.unlock()
    }

    Function("scheduleIdleDisconnect") { (delayMs: Double) -> Void in
      self.scheduleIdleDisconnect(delayMilliseconds: delayMs)
    }

    Function("cancelIdleDisconnect") { () -> Void in
      self.cancelIdleDisconnect()
    }

    Function("isDeviceConnected") { () -> Bool in
      self.node.isDeviceConnected()
    }

    Function("getRecordFileList") { () -> Void in
      self.ensureInitialized()
      self.node.getRecordFileList()
    }

    Function("startTransfer") { (name: String, totalBytes: Double, offset: Double) -> String in
      self.beginTransfer(name: name, totalBytes: totalBytes, offset: offset, end: nil)
    }

    Function("startTransferRange") { (name: String, totalBytes: Double, offset: Double, end: Double) -> String in
      self.beginTransfer(name: name, totalBytes: totalBytes, offset: offset, end: end)
    }

    Function("getLastTransfer") { () -> PNoteTransferInfo in
      self.lock.lock()
      defer { self.lock.unlock() }

      return PNoteTransferInfo(path: self.lastTransferPath, format: self.lastTransferFormat)
    }

    Function("stopTransfer") { (name: String) -> Void in
      self.cancelTransfer(message: "transfer cancelled")
      self.node.stopGetFile(name)
    }

    Function("deleteFile") { (name: String) -> Void in
      self.node.delFileData(name)
    }

    Function("deleteAllFiles") { () -> Void in
      self.node.delAllFileData()
    }

    Function("getBattery") { () -> Void in
      self.ensureInitialized()
      self.node.getCBC()
    }

    Function("getSn") { () -> Void in
      self.ensureInitialized()
      self.node.getSn()
    }

    Function("getCapacity") { () -> Void in
      self.node.getDeviceCapacity()
    }

    Function("getDeviceVersion") { () -> Void in
      self.node.getDeviceVersion()
    }

    Function("getDeviceGain") { () -> Void in
      self.node.getDeviceGain()
    }

    Function("setDeviceGain") { (gain: Int) -> Void in
      self.node.setDeviceGain(Int32(gain))
    }

    Function("getRecordState") { () -> Void in
      self.node.getRecordState()
    }

    Function("startRecord") { () -> Void in
      self.ensureInitialized()
      self.node.startRecord()
    }

    Function("pauseRecord") { () -> Void in
      self.node.pauseRecord()
    }

    Function("continueRecord") { () -> Void in
      self.node.continueRecord()
    }

    Function("stopRecord") { () -> Void in
      self.node.stopRecord()
    }

    Function("getRecordingFileName") { () -> Void in
      self.node.getFileNameOnlyRecording()
    }

    Function("getRecordingTime") { () -> Void in
      self.node.getTimeOnlyRecording()
    }

    Function("syncTime") { () -> Void in
      self.node.syncTime()
    }

    Function("sendAppShowState") { (state: Int) -> Void in
      self.node.sendAppShowState(Int32(state))
    }

    Function("startRecordingSync") { (recordingId: String, baseUrl: String, token: String) -> Bool in
      // Android keeps the upload alive with a foreground service. iOS has no
      // equivalent, and the plan is to verify foreground transfers first, so
      // this stays a no-op instead of silently pretending a background job
      // exists. See docs/ios-development-plan.md risk 3. The unused arguments
      // keep the JS signature identical across platforms.
      _ = (recordingId, baseUrl, token)

      // `true` = the hand-off was accepted: nothing to replay on the next
      // foreground, which is exactly how a refused Android start differs.
      return true
    }

    Function("stopRecordingSync") { () -> Void in
      // See startRecordingSync.
    }

    Function("setKeepScreenOn") { (keepOn: Bool) -> Void in
      DispatchQueue.main.async {
        UIApplication.shared.isIdleTimerDisabled = keepOn
      }
    }

    OnDestroy {
      self.cancelIdleDisconnect()
      self.cancelTransfer(message: "module destroyed")
    }
  }

  // MARK: - Lifecycle

  private var node: PNode {
    PNoteSharedNode()
  }

  private func ensureInitialized() {
    lock.lock()
    defer { lock.unlock() }

    guard !initialized else {
      return
    }

    // Android does the same: vendor logs off, events only.
    PNode.setShowLog(false)
    let instance = PNoteSharedNode()
    instance.delegate = bridge
    initialized = true
  }

  // MARK: - Idle disconnect

  private func scheduleIdleDisconnect(delayMilliseconds: Double) {
    lock.lock()
    idleGeneration += 1
    let generation = idleGeneration
    lock.unlock()

    let delay = max(delayMilliseconds, 0) / 1000
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self else {
        return
      }

      self.lock.lock()
      let isCurrent = self.idleGeneration == generation
      self.lock.unlock()

      guard isCurrent else {
        return
      }

      self.cancelTransfer(message: "connection closed", notify: false)
      self.node.closeConnect()
      self.lock.lock()
      self.connectedAddress = nil
      self.lock.unlock()
    }
  }

  private func cancelIdleDisconnect() {
    lock.lock()
    idleGeneration += 1
    lock.unlock()
  }

  // MARK: - Transfer

  private func beginTransfer(name: String, totalBytes: Double, offset: Double, end: Double?) -> String {
    ensureInitialized()
    // A leftover stream from an abandoned transfer must be dropped silently: it
    // is not an error of the transfer that is starting now.
    cancelTransfer(message: "previous transfer replaced", notify: false)

    guard let directory = audioDirectory() else {
      sendEvent("onTransferError", ["name": name, "message": "无法创建录音缓存目录"])

      return ""
    }

    let safeName = PNoteModule.safeFileName(name)
    let baseURL = directory.appendingPathComponent(safeName)

    lock.lock()
    transferName = name
    transferTargetPath = baseURL.deletingPathExtension().appendingPathExtension("ogg").path
    transferTotal = max(totalBytes, 0)
    transferBytes = 0
    transferChunks.removeAll(keepingCapacity: false)
    lastProgressAt = .distantPast
    lastProgressBytes = 0
    lock.unlock()

    // The vendor SDK takes the offset as a string, unlike the Android AAR.
    let startOffset = offset > 0 ? String(Int(offset)) : "0"
    // The importer splits this selector into `startGetFileByFrom(toEnd:_:_:)`.
    if let end, end > offset {
      node.startGetFileByFrom(toEnd: name, startOffset, String(Int(end)))
    } else {
      node.startGetFile(name, startOffset)
    }

    // iOS writes only the finished Ogg file, so this path does not exist yet.
    // It is returned for parity with the Android module, whose caller ignores it.
    return baseURL.path
  }

  fileprivate func appendFileChunk(_ data: Data) {
    lock.lock()
    guard transferName != nil else {
      lock.unlock()

      return
    }
    transferChunks.append(data)
    transferBytes += data.count
    let name = transferName ?? ""
    let bytes = transferBytes
    let total = transferTotal
    let now = Date()
    let step = max(1024, total / 100)
    let shouldReport =
      now.timeIntervalSince(lastProgressAt) >= 0.1
      || Double(bytes) - Double(lastProgressBytes) >= step
      || (total > 0 && Double(bytes) >= total)
    if shouldReport {
      lastProgressAt = now
      lastProgressBytes = bytes
    }
    lock.unlock()

    if shouldReport {
      sendEvent("onTransferProgress", ["name": name, "bytes": Double(bytes), "total": total])
    }
  }

  private func finishTransfer(success: Bool, message: String?) {
    lock.lock()
    guard let name = transferName else {
      lock.unlock()

      return
    }
    let frames = transferChunks
    let targetPath = transferTargetPath
    transferName = nil
    transferTargetPath = nil
    transferChunks = Data()
    transferBytes = 0
    transferTotal = 0
    lock.unlock()

    guard success, let targetPath else {
      sendEvent("onTransferError", ["name": name, "message": message ?? "录音传输失败"])

      return
    }

    var wrapped: UnsafeMutablePointer<UInt8>?
    var wrappedLength = 0
    let result = frames.withUnsafeBytes { (buffer: UnsafeRawBufferPointer) -> Int32 in
      guard let base = buffer.bindMemory(to: UInt8.self).baseAddress else {
        return -1
      }

      return OggOpusWrapFrames(
        base,
        buffer.count,
        UInt32.random(in: 1...UInt32.max),
        &wrapped,
        &wrappedLength
      )
    }

    guard result == 0, let wrappedBytes = wrapped else {
      sendEvent("onTransferError", ["name": name, "message": "无法封装录音文件"])

      return
    }
    defer { OggOpusFree(wrappedBytes) }

    let targetURL = URL(fileURLWithPath: targetPath)
    do {
      try Data(bytes: wrappedBytes, count: wrappedLength).write(to: targetURL, options: .atomic)
    } catch {
      sendEvent("onTransferError", ["name": name, "message": "无法写入录音文件"])

      return
    }

    lock.lock()
    lastTransferPath = targetURL.path
    lastTransferFormat = "ogg"
    lock.unlock()

    sendEvent("onTransferComplete", [
      "name": name,
      "path": targetURL.path,
      "bytes": Double(wrappedLength),
      "format": "ogg",
    ])
  }

  private func cancelTransfer(message: String, notify: Bool = true) {
    lock.lock()
    let name = transferName
    transferName = nil
    transferTargetPath = nil
    transferChunks = Data()
    transferBytes = 0
    transferTotal = 0
    lock.unlock()

    // Nothing has been written yet, so there is no partial file to clean up.
    guard notify, let name else {
      return
    }

    sendEvent("onTransferError", ["name": name, "message": message])
  }

  private func audioDirectory() -> URL? {
    guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
      return nil
    }

    lock.lock()
    let address = connectedAddress
    lock.unlock()

    let directory = base
      .appendingPathComponent("pnote", isDirectory: true)
      .appendingPathComponent(PNoteModule.safeNamespace(address), isDirectory: true)

    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

      return directory
    } catch {
      return nil
    }
  }

  // MARK: - Vendor events

  fileprivate func handleDeviceData(_ raw: String) {
    if let data = raw.data(using: .utf8),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    {
      let command = PNoteModule.stringValue(object["cmd"])
      let payload = object["data"] as? [String: Any]

      switch command {
      case "5":
        // The terminal event of a file transfer.
        switch PNoteModule.intValue(payload?["record_file_state"]) {
        case 0:
          finishTransfer(success: true, message: nil)
        case 1, 2, 3:
          finishTransfer(
            success: false,
            message: "record_file_state=\(PNoteModule.intValue(payload?["record_file_state"]))"
          )
        default:
          break
        }
      case "8":
        // A physical-button press is a request; the card only acts once the app
        // acknowledges it with the matching call.
        switch PNoteModule.intValue(payload?["event"]) {
        case 1:
          node.startBtnBackRecord()
        case 3:
          node.stopBtnBackRecord()
        case 5:
          node.pauseBtnBackRecord()
        case 7:
          node.continueBtnBackRecord()
        default:
          break
        }
      default:
        break
      }
    }

    // A malformed vendor event is still forwarded raw; the JS parser owns the
    // `cmd` semantics and must see everything the card sent.
    sendEvent("onDeviceEvent", ["raw": raw])
  }

  // MARK: - Helpers

  private static func stringValue(_ value: Any?) -> String? {
    if let text = value as? String {
      return text
    }
    if let number = value as? NSNumber {
      return number.stringValue
    }

    return nil
  }

  private static func intValue(_ value: Any?) -> Int {
    if let number = value as? NSNumber {
      return number.intValue
    }
    if let text = value as? String, let parsed = Int(text) {
      return parsed
    }

    return -1
  }

  /// Matches the Android module: strip path separators so a vendor-supplied name
  /// can never escape the cache directory.
  private static func safeFileName(_ name: String) -> String {
    let sanitized = name
      .replacingOccurrences(of: "\\", with: "_")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "..", with: "_")

    return sanitized.isEmpty ? "recording.opus" : sanitized
  }

  /// Same normalisation as the Android module, so both platforms keep one
  /// directory per card.
  private static func safeNamespace(_ address: String?) -> String {
    let normalized = (address ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let mapped = normalized.map { character -> Character in
      character.isLetter || character.isNumber ? character : "-"
    }
    let collapsed = String(mapped)
      .split(separator: "-", omittingEmptySubsequences: true)
      .joined(separator: "-")

    return collapsed.isEmpty ? "default" : collapsed
  }
}
