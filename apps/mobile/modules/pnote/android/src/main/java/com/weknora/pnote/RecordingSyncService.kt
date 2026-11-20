package com.weknora.pnote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Keeps the process alive while the card transfer and upload run. The actual
 * BLE and HTTP work stays in the existing native/JS layers; this service only
 * supplies the Android foreground-service guarantee the product promises when
 * the user locks the screen.
 */
class RecordingSyncService : Service() {
  override fun onCreate() {
    super.onCreate()
    createChannel(this)
    startForeground(NOTIFICATION_ID, buildNotification(this))
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    private const val CHANNEL_ID = "recording_sync"
    private const val NOTIFICATION_ID = 4107

    fun start(context: Context) {
      val intent = Intent(context, RecordingSyncService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, RecordingSyncService::class.java))
    }

    private fun createChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        return
      }
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "录音整理", NotificationManager.IMPORTANCE_LOW).apply {
          description = "录音同步与整理期间保持任务运行"
          setShowBadge(false)
        },
      )
    }

    private fun buildNotification(context: Context): Notification =
      NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.stat_sys_upload)
        .setContentTitle("正在整理录音")
        .setContentText("录音会在后台继续上传和整理")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .build()
  }
}
