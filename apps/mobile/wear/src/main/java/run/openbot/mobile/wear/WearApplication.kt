package run.openbot.mobile.wear

import android.app.Application
import android.content.res.Configuration
import run.openbot.mobile.wear.core.WatchAvatarFiles
import run.openbot.mobile.wear.core.WatchKeychain
import run.openbot.mobile.wear.core.WatchText
import run.openbot.mobile.wear.core.WearHaptics
import run.openbot.mobile.wear.data.WearPreferences
import run.openbot.mobile.wear.surface.WearSurfaces

class WearApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    WatchText.install(this)
    WearPreferences.install(this)
    WatchKeychain.install(this)
    WatchAvatarFiles.install(this)
    WearHaptics.install(this)
    WearSurfaces.install(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    WatchText.install(this)
  }
}
