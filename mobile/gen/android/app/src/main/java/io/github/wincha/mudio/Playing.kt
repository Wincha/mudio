package io.github.wincha.mudio

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class OnArgs {
  var on: Boolean = false
}

/** La página dice cuándo suena y cuándo está a pantalla completa. */
@TauriPlugin
class Playing(private val activity: Activity) : Plugin(activity) {
  @Command
  fun playing(invoke: Invoke) {
    val service = Intent(activity, PlayingService::class.java)
    try {
      if (invoke.parseArgs(OnArgs::class.java).on) ContextCompat.startForegroundService(activity, service) else activity.stopService(service)
    } catch (e: IllegalStateException) {
      // Ya no está delante: Android no deja empezar desde ahí.
      return invoke.reject(e.message)
    }
    invoke.resolve()
  }

  /** Las barras del sistema: deslizando desde el borde vuelven un momento. */
  @Command
  fun full(invoke: Invoke) {
    val on = invoke.parseArgs(OnArgs::class.java).on
    activity.runOnUiThread {
      WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) hide(WindowInsetsCompat.Type.systemBars()) else show(WindowInsetsCompat.Type.systemBars())
      }
    }
    invoke.resolve()
  }
}

/** Mientras está, Android deja sonar a mudio con la pantalla apagada o con otra aplicación delante. No hace nada más. */
class PlayingService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.app_name), NotificationManager.IMPORTANCE_LOW))
    }
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    val notice = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.icon_bars).setContentTitle(getString(R.string.app_name)).setContentIntent(open).setOngoing(true).build()
    ServiceCompat.startForeground(this, 1, notice, if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0)
    // Si Android cierra mudio, no hay nada que retomar.
    return START_NOT_STICKY
  }

  /** Se ha quitado de las aplicaciones abiertas. */
  override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()

  private companion object { const val CHANNEL = "playing" }
}
