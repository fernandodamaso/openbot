package run.openbot.watch

import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import run.openbot.car.HeadlessReact

private const val COMMAND_EVENT = "onWatchCommand"
private const val STATE_EVENT = "onWatchState"
private const val VOICE_EVENT = "onWatchVoice"
private const val VOICE_CLOSED_EVENT = "onWatchVoiceClosed"
private const val LIVE_MESSAGE_EVENT = "onWatchLiveMessage"
private const val LIVE_STATE_EVENT = "onWatchLiveState"

private class LiveVoiceException(message: String) : CodedException("ERR_WATCH_LIVE", message, null)

class WatchModule : Module() {
  @Volatile private var live: WatchLivePeer? = null

  private val context
    get() = appContext.reactContext?.applicationContext

  override fun definition() = ModuleDefinition {
    Name("OpenBotWatch")

    Events(
      COMMAND_EVENT,
      STATE_EVENT,
      VOICE_EVENT,
      VOICE_CLOSED_EVENT,
      LIVE_MESSAGE_EVENT,
      LIVE_STATE_EVENT,
    )

    Constant("supported") {
      context?.let(WatchLink::isSupported) ?: false
    }

    Constant("voiceSupported") {
      context?.let(WatchLink::isSupported) ?: false
    }

    Function("voiceReady") {
      (appContext.reactContext as? ReactContext)?.let(HeadlessReact::watchReady)
    }

    Function("sendVoice") { message: String ->
      WatchVoiceLink.send(message)
    }

    Function("closeVoice") {
      WatchVoiceLink.close()
    }

    AsyncFunction("liveOffer") { promise: Promise ->
      val application = context
      if (application == null) {
        promise.reject(LiveVoiceException("The app is not ready."))
        return@AsyncFunction
      }
      closeLive()
      lateinit var next: WatchLivePeer
      next = WatchLivePeer(
        application,
        onMessage = { if (live === next) sendEvent(LIVE_MESSAGE_EVENT, mapOf("data" to it)) },
        onState = { if (live === next) sendEvent(LIVE_STATE_EVENT, mapOf("state" to it)) },
      )
      live = next
      next.offer { result ->
        result.fold(promise::resolve) {
          if (live === next) live = null
          next.close()
          promise.reject(LiveVoiceException(it.message ?: "The live voice of the watch could not start."))
        }
      }
    }

    AsyncFunction("liveAnswer") { sdp: String, promise: Promise ->
      val current = live
      if (current == null) {
        promise.reject(LiveVoiceException("The live voice of the watch is closed."))
        return@AsyncFunction
      }
      current.answer(sdp) { result ->
        result.fold({ promise.resolve(null) }) {
          promise.reject(LiveVoiceException(it.message ?: "The answer was refused."))
        }
      }
    }

    Function("liveMicrophone") { enabled: Boolean ->
      live?.microphone(enabled)
    }

    Function("liveAudible") { enabled: Boolean ->
      live?.audible(enabled)
    }

    Function("liveLevels") {
      live?.levels ?: mapOf("microphone" to 0f, "reply" to 0f)
    }

    Function("liveClose") {
      closeLive()
    }

    Function("state") {
      WatchLink.state()
    }

    Function("updateContext") { payload: String ->
      WatchLink.update(payload)
    }

    Function("respond") { id: String, result: String ->
      WatchLink.respond(id, result)
    }

    OnCreate {
      context?.let(WatchLink::activate)
    }

    OnStartObserving {
      context?.let(WatchLink::activate)
      WatchLink.listen(
        this@WatchModule,
        commands = { id, command -> sendEvent(COMMAND_EVENT, mapOf("id" to id, "command" to command)) },
        state = { sendEvent(STATE_EVENT, WatchLink.state()) },
      )
    }

    OnStopObserving {
      WatchLink.stopListening(this@WatchModule)
    }

    OnStartObserving(VOICE_EVENT) {
      WatchVoiceLink.listen(
        this@WatchModule,
        message = { sendEvent(VOICE_EVENT, mapOf("message" to it)) },
        closed = { sendEvent(VOICE_CLOSED_EVENT, emptyMap<String, Any?>()) },
      )
    }

    OnStopObserving(VOICE_EVENT) {
      WatchVoiceLink.stopListening(this@WatchModule)
    }

    OnActivityEntersForeground {
      WatchLink.refresh()
    }

    OnDestroy {
      WatchLink.stopListening(this@WatchModule)
      WatchVoiceLink.stopListening(this@WatchModule)
      closeLive()
    }
  }

  private fun closeLive() {
    val current = live
    live = null
    current?.close()
  }
}
