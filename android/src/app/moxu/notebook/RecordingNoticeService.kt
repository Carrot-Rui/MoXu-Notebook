package app.moxu.notebook

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/** WebView owns the audio stream. The notification shares its lifetime. */
class RecordingNoticeService : Service() {
    companion object {
        private const val CHANNEL = "notebook_recording"
        private const val NOTICE_ID = 117
        private var wanted = false
        private var live: RecordingNoticeService? = null
        private var interruption: Runnable? = null

        @JvmStatic @Synchronized fun listen(callback: Runnable) { interruption = callback }
        @JvmStatic @Synchronized fun unlisten(callback: Runnable) {
            if (interruption === callback) interruption = null
        }
        @JvmStatic @Synchronized fun active(): Boolean = wanted

        @JvmStatic @Synchronized fun start(context: Context): Boolean {
            if (wanted || !NativePrivacy.accepted(context) || !microphoneAllowed(context)) return false
            wanted = true
            return try {
                context.startForegroundService(Intent(context, RecordingNoticeService::class.java))
                true
            } catch (denied: RuntimeException) {
                wanted = false
                false
            }
        }
        @JvmStatic @Synchronized fun finish() {
            wanted = false
            Handler(Looper.getMainLooper()).post { stopIfDone() }
        }
        @Synchronized private fun stopIfDone() {
            if (!wanted) live?.let { it.stopForeground(STOP_FOREGROUND_REMOVE); it.stopSelf() }
        }
        @Synchronized private fun interruptCapture() {
            interruption?.let { Handler(Looper.getMainLooper()).post(it) }
        }
        private fun microphoneAllowed(context: Context) =
            context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!NativePrivacy.accepted(this) || !microphoneAllowed(this)) {
            finish(); stopSelf(startId); interruptCapture()
            return START_NOT_STICKY
        }
        try {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, "手写录音", NotificationManager.IMPORTANCE_LOW)
            )
            val open = Intent().setClassName(this, "app.moxu.notebook.MainActivity").apply {
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            val content = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val builder = Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("墨序笔记正在录音…").setContentText("点此返回笔记，可暂停或结束录音")
                .setContentIntent(content).setOngoing(true).setOnlyAlertOnce(true).setCategory(Notification.CATEGORY_SERVICE)
            if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTICE_ID, builder.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTICE_ID, builder.build())
            }
            synchronized(Companion) { live = this; stopIfDone() }
        } catch (failure: RuntimeException) {
            finish(); stopSelf(startId); interruptCapture()
        }
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) { finish(); interruptCapture(); super.onTaskRemoved(rootIntent) }
    override fun onDestroy() {
        synchronized(Companion) { if (live === this) live = null }
        super.onDestroy()
    }
    override fun onBind(intent: Intent?): IBinder? = null
}
