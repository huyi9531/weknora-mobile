package com.weknora.pnote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Keeps the process alive while the card transfer and server-side ASR/summary
 * run. It also polls the recording endpoint so the "ready" notification is
 * posted even when the React Native JS timers are paused in the background.
 *
 * The token is passed in-memory only. It is never written to logs or disk.
 */
class RecordingSyncService : Service() {
  private var worker: Thread? = null
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    createChannels(this)
    acquireWakeLock()
    startForeground(SYNC_NOTIFICATION_ID, buildSyncNotification(this))
    Log.i(TAG, "service_create")
  }

  /**
   * A foreground service keeps the process alive, but it does not stop the CPU
   * from suspending when the screen is off. Without a partial wake lock the
   * upload/poll worker freezes in Doze and misses long ASR/summary completion
   * until the user wakes the phone. Hold it only for this bounded sync window.
   */
  private fun acquireWakeLock() {
    try {
      val power = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Guohe:recording-sync").apply {
        setReferenceCounted(false)
        acquire(WAKE_LOCK_TIMEOUT_MS)
      }
      Log.i(TAG, "wake_lock_acquired")
    } catch (error: Exception) {
      wakeLock = null
      Log.w(TAG, "wake_lock_unavailable: ${error.javaClass.simpleName}")
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val incomingId = intent?.getStringExtra(EXTRA_RECORDING_ID).orEmpty()

    Log.i(TAG, "service_start id=${incomingId.ifBlank { "anchor" }}")
    startWorker(
      intent?.getStringExtra(EXTRA_RECORDING_ID),
      intent?.getStringExtra(EXTRA_BASE_URL),
      intent?.getStringExtra(EXTRA_TOKEN),
    )
    // Do not let the system restart the service with a null intent after a
    // process death: that would pin an ongoing "正在整理录音" notification with
    // no worker behind it. JS re-arms the job on the next foreground.
    return START_NOT_STICKY
  }

  /**
   * Delivers the job in-process. `startForegroundService()` from the background is
   * refused on Android 12+ (mAllowStartForeground false), which used to drop the
   * recording id silently: no ready notification, and the ongoing sync
   * notification stayed until the process died.
   */
  private fun startWorker(recordingId: String?, baseUrl: String?, token: String?) {
    val id = recordingId.orEmpty()
    val url = baseUrl.orEmpty()
    val auth = token.orEmpty()

    if (id.isBlank() || url.isBlank() || auth.isBlank()) {
      Log.d(TAG, "worker_skipped reason=blank_job")

      return
    }

    worker?.interrupt()
    Log.i(TAG, "worker_start id=$id")
    worker = Thread({ pollRecording(id, url.trimEnd('/'), auth) }, "recording-sync").also { it.start() }
  }

  override fun onDestroy() {
    Log.i(TAG, "service_destroy")
    if (instance === this) {
      instance = null
    }
    worker?.interrupt()
    worker = null
    wakeLock?.let { lock ->
      if (lock.isHeld) {
        lock.release()
      }
    }
    wakeLock = null
    Log.i(TAG, "wake_lock_released")
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun pollRecording(recordingId: String, baseUrl: String, token: String) {
    var attempts = 0
    var missing = 0
    var outcome = "max_polls"
    while (!Thread.currentThread().isInterrupted && attempts < MAX_POLLS) {
      val status = fetchStatus(recordingId, baseUrl, token)
      when {
        status == "ready" || status == "archived" -> {
          outcome = "terminal:$status"
          Log.i(TAG, "poll_terminal id=$recordingId status=$status attempts=$attempts")
          postSummary(recordingId, ready = true)
          break
        }
        status == "failed" -> {
          outcome = "terminal:failed"
          Log.w(TAG, "poll_terminal id=$recordingId status=failed attempts=$attempts")
          postSummary(recordingId, ready = false)
          break
        }
        status == null -> {
          missing += 1
          if (missing == 1) {
            Log.w(TAG, "poll_unavailable id=$recordingId attempts=$attempts")
          }
          if (missing >= MAX_MISSING) {
            outcome = "missing_row"
            Log.w(TAG, "poll_give_up id=$recordingId reason=missing_row missing=$missing attempts=$attempts")
            break
          }
        }
        else -> {
          if (missing > 0) {
            Log.i(TAG, "poll_recovered id=$recordingId status=$status afterMissing=$missing")
          }
          missing = 0
        }
      }
      attempts += 1
      try {
        Thread.sleep(POLL_INTERVAL_MS)
      } catch (_: InterruptedException) {
        outcome = "interrupted"
        Thread.currentThread().interrupt()
        break
      }
    }
    if (outcome == "max_polls") {
      Log.w(TAG, "poll_give_up id=$recordingId reason=max_polls attempts=$attempts")
    } else if (outcome == "interrupted") {
      Log.d(TAG, "poll_interrupted id=$recordingId attempts=$attempts")
    }
    stopSelf()
  }

  private fun fetchStatus(recordingId: String, baseUrl: String, token: String): String? {
    var connection: HttpURLConnection? = null
    return try {
      val url = URL("$baseUrl/api/v1/recordings/$recordingId")
      connection = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 10_000
        readTimeout = 15_000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Accept", "application/json")
      }
      if (connection.responseCode !in 200..299) {
        return null
      }
      val body = connection.inputStream.bufferedReader().use { it.readText() }
      JSONObject(body).optJSONObject("data")?.optString("status")?.takeIf { it.isNotBlank() }
    } catch (_: Exception) {
      null
    } finally {
      connection?.disconnect()
    }
  }

  private fun postSummary(recordingId: String, ready: Boolean) {
    val manager = getSystemService(NotificationManager::class.java)
    val launch = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
      data = Uri.parse("guohe://recordings/$recordingId")
    }
    val pendingIntent = launch?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val notification = NotificationCompat.Builder(this, SUMMARY_CHANNEL_ID)
      .setSmallIcon(android.R.drawable.stat_notify_chat)
      .setContentTitle(if (ready) "录音已整理好" else "录音整理失败")
      .setContentText(if (ready) "打开查看纪要，或直接分享" else "打开 App 查看并重试")
      .setAutoCancel(true)
      .setSilent(true)
      .setContentIntent(pendingIntent)
      .build()
    manager.notify(SUMMARY_NOTIFICATION_ID, notification)
    Log.i(TAG, "summary_notification id=$recordingId ready=$ready")
  }

  companion object {
    private const val TAG = "RecordingSyncService"
    private const val SYNC_CHANNEL_ID = "recording_sync"
    private const val SUMMARY_CHANNEL_ID = "recording_summary"
    private const val SYNC_NOTIFICATION_ID = 4107
    private const val SUMMARY_NOTIFICATION_ID = 4108
    private const val POLL_INTERVAL_MS = 3_000L
    private const val MAX_POLLS = 600
    private const val MAX_MISSING = 10
    private const val WAKE_LOCK_TIMEOUT_MS = 60 * 60 * 1000L
    private const val EXTRA_RECORDING_ID = "recording_id"
    private const val EXTRA_BASE_URL = "base_url"
    private const val EXTRA_TOKEN = "token"

    /**
     * The service is already in the foreground for the whole transfer window, so a
     * second call must not try to start it again (that path is blocked from the
     * background). Reuse the live instance; only fall back to startService when no
     * instance exists yet.
     */
    @Volatile
    private var instance: RecordingSyncService? = null

    /**
     * Starts the sync window and reports whether the platform accepted it.
     *
     * Android 12+ refuses `startForegroundService()` while the process has no
     * visible activity (`ForegroundServiceStartNotAllowedException:
     * mAllowStartForeground false`), and the throw crosses the JS bridge: every
     * caller sits inside a React effect or a stop handler, so it used to unmount
     * the tree and park the app on the "Something went wrong" screen. The service
     * is only a process anchor plus the "ready" notification — the JS side keeps
     * polling on its own — so a refusal is reported as false and nothing more.
     */
    fun start(
      context: Context,
      recordingId: String? = null,
      baseUrl: String? = null,
      token: String? = null,
    ): Boolean {
      Log.i(TAG, "start_requested id=${recordingId.orEmpty().ifBlank { "anchor" }}")
      val running = instance

      if (running != null) {
        running.startWorker(recordingId, baseUrl, token)

        return true
      }

      val intent = Intent(context, RecordingSyncService::class.java).apply {
        putExtra(EXTRA_RECORDING_ID, recordingId)
        putExtra(EXTRA_BASE_URL, baseUrl)
        putExtra(EXTRA_TOKEN, token)
      }

      return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
        true
      } catch (error: Exception) {
        // Covers the Android 12+ background refusal, a missing foreground service
        // type on Android 14+ and a stripped permission. Never log the token.
        Log.w(TAG, "foreground service start refused: ${error.javaClass.simpleName}")
        false
      }
    }

    fun stop(context: Context) {
      val running = instance

      if (running != null) {
        running.stopSelf()

        return
      }

      context.stopService(Intent(context, RecordingSyncService::class.java))
    }

    private fun createChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        return
      }
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(
        NotificationChannel(SYNC_CHANNEL_ID, "录音整理", NotificationManager.IMPORTANCE_LOW).apply {
          description = "录音同步与整理期间保持任务运行"
          setShowBadge(false)
        },
      )
      manager.createNotificationChannel(
        NotificationChannel(SUMMARY_CHANNEL_ID, "录音整理", NotificationManager.IMPORTANCE_DEFAULT).apply {
          description = "录音整理完成提醒"
          setShowBadge(true)
          setSound(null, null)
        },
      )
    }

    private fun buildSyncNotification(context: Context): Notification =
      NotificationCompat.Builder(context, SYNC_CHANNEL_ID)
        .setSmallIcon(android.R.drawable.stat_sys_upload)
        .setContentTitle("正在整理录音")
        .setContentText("录音会在后台继续上传和整理")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .build()
  }
}
