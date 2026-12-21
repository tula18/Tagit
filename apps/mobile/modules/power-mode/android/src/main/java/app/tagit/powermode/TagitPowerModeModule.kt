package app.tagit.powermode

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Battery saver state for the scan screen (blurred camera panels switch off while it is on). */
class TagitPowerModeModule : Module() {
  private var receiver: BroadcastReceiver? = null

  private val context: Context?
    get() = appContext.reactContext

  private fun powerSave(): Boolean =
    (context?.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode ?: false

  override fun definition() = ModuleDefinition {
    Name("TagitPowerMode")
    Events("onChange")

    Function("isPowerSaveMode") { powerSave() }

    OnStartObserving {
      val ctx = context ?: return@OnStartObserving
      val r = object : BroadcastReceiver() {
        override fun onReceive(c: Context?, intent: Intent?) {
          sendEvent("onChange", mapOf("powerSaveMode" to powerSave()))
        }
      }
      ctx.registerReceiver(r, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED))
      receiver = r
    }

    OnStopObserving {
      receiver?.let { r -> runCatching { context?.unregisterReceiver(r) } }
      receiver = null
    }
  }
}
