package run.openbot.mobile.wear.voice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.util.Log
import run.openbot.mobile.wear.R

class VoiceCallService : Service() {
  companion object {
    private const val CHANNEL = "voice"
    private const val NOTIFICATION = 41
    private const val NAME = "name"
    private const val TAG = "OpenBotWearVoice"

    fun start(context: Context, name: String) {
      try {
        context.startService(Intent(context, VoiceCallService::class.java).putExtra(NAME, name))
      } catch (error: RuntimeException) {
        Log.w(TAG, "The voice call has no foreground service", error)
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, VoiceCallService::class.java))
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      startForeground(
        NOTIFICATION,
        notification(intent?.getStringExtra(NAME).orEmpty()),
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
      )
    } catch (error: RuntimeException) {
      Log.w(TAG, "The voice call did not go to the foreground", error)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    VoiceCalls.end()
  }

  private fun notification(name: String): Notification {
    val app = getString(R.string.app_name)
    getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel(CHANNEL, app, NotificationManager.IMPORTANCE_LOW))
    val open = packageManager.getLaunchIntentForPackage(packageName)
    return Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_openbot_eyes)
      .setContentTitle(name.ifEmpty { app })
      .setCategory(Notification.CATEGORY_CALL)
      .setOngoing(true)
      .setContentIntent(open?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) })
      .build()
  }
}
