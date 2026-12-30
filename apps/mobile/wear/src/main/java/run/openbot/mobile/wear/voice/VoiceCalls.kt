package run.openbot.mobile.wear.voice

import android.content.Context
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import run.openbot.mobile.wear.core.AgentKey
import run.openbot.mobile.wear.core.WearHaptic
import run.openbot.mobile.wear.core.WearHaptics
import run.openbot.mobile.wear.link.PhoneLink

enum class VoicePhase {
  Starting,
  Listening,
  Thinking,
  Speaking,
  Offline;

  companion object {
    fun of(value: String): VoicePhase = entries.firstOrNull { it.name.equals(value, ignoreCase = true) } ?: Starting
  }
}

enum class VoiceFailure {
  Phone,
  Timeout,
  Microphone,
}

data class VoiceCallState(
  val id: String,
  val name: String,
  val phase: VoicePhase = VoicePhase.Starting,
  val muted: Boolean = false,
  val phoneVoice: Boolean = false,
  val label: String = "",
  val caption: String = "",
  val spoken: String = "",
  val heard: String = "",
  val error: String? = null,
  val failure: VoiceFailure? = null,
  val ended: Boolean = false,
) {
  val canInterrupt: Boolean
    get() = !ended && (phase == VoicePhase.Thinking || phase == VoicePhase.Speaking)

  val canSendNow: Boolean
    get() = !ended && phase == VoicePhase.Listening && !muted && phoneVoice

  fun showing(next: String, nextPhase: VoicePhase, phoneVoice: Boolean): VoiceCallState {
    if (nextPhase != VoicePhase.Speaking) return copy(caption = next, spoken = "", heard = next)
    val words = if (next == heard) "" else next
    val finished =
      when {
        phase != VoicePhase.Speaking -> ""
        phoneVoice && caption.isNotEmpty() && !words.startsWith(caption) ->
          listOf(spoken, caption).filter(String::isNotEmpty).joinToString(" ").takeLast(SPOKEN_LIMIT)
        else -> spoken
      }
    return copy(caption = words, spoken = finished)
  }

  private companion object {
    const val SPOKEN_LIMIT = 400
  }
}

object VoiceCalls {
  private const val START_LIMIT_MS = 25_000L
  private const val LEVEL_EVERY_MS = 50L

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private val mutableState = MutableStateFlow<VoiceCallState?>(null)
  private val mutableLevel = MutableStateFlow(0f)
  private var running: Call? = null

  val state: StateFlow<VoiceCallState?> = mutableState.asStateFlow()
  val level: StateFlow<Float> = mutableLevel.asStateFlow()

  fun start(context: Context, key: AgentKey, channel: Boolean, name: String) {
    end()
    val call = Call(context.applicationContext, key, channel, name)
    running = call
    mutableState.value = VoiceCallState(call.id, name)
    call.start()
  }

  suspend fun phoneNear(context: Context): Boolean = PhoneLink(context.applicationContext).isPhoneNear()

  fun toggleMute() {
    val muted = mutableState.value?.muted ?: return
    WearHaptics.play(WearHaptic.Click)
    running?.request("mute") { put("muted", !muted) }
  }

  fun interrupt() {
    if (mutableState.value?.canInterrupt != true) return
    WearHaptics.play(WearHaptic.Click)
    running?.request("interrupt")
  }

  fun sendNow() {
    if (mutableState.value?.canSendNow != true) return
    WearHaptics.play(WearHaptic.Click)
    running?.request("sendNow")
  }

  fun end() {
    val call = running
    running = null
    mutableState.value = null
    if (call == null) return
    call.request("end")
    call.release()
    WearHaptics.play(WearHaptic.Success)
  }

  private fun finish(call: Call, error: String? = null, failure: VoiceFailure? = null) {
    if (running !== call) return
    running = null
    call.release()
    WearHaptics.play(if (error == null && failure == null) WearHaptic.Success else WearHaptic.Failure)
    mutableState.value = mutableState.value?.copy(ended = true, error = error, failure = failure)
  }

  private fun update(call: Call, message: JSONObject) {
    if (running !== call) return
    val current = mutableState.value ?: return
    val phase = VoicePhase.of(message.optString("phase"))
    val muted = message.optBoolean("muted")
    if (phase == VoicePhase.Listening && current.phase != phase && !muted) WearHaptics.play(WearHaptic.Click)
    val phoneVoice = message.optString("engine") == "phone"
    mutableState.value =
      current.showing(message.optString("caption"), phase, phoneVoice).copy(
        phase = phase,
        muted = muted,
        phoneVoice = phoneVoice,
        label = message.optString("label"),
        error = message.text("error"),
      )
  }

  private fun JSONObject.text(name: String): String? = if (isNull(name)) null else optString(name).ifEmpty { null }

  private class Call(
    private val context: Context,
    private val key: AgentKey,
    private val channel: Boolean,
    private val name: String,
  ) : VoiceLinkListener {
    val id: String = UUID.randomUUID().toString()
    private val link = VoiceLink(context, this)
    private val player = VoicePlayer(link::played)
    private val recorder = VoiceRecorder({ player.speaking }, link::microphone) { fail(VoiceFailure.Microphone) }
    private val focus = VoiceFocus(context) { lostFocus() }
    private val jobs = mutableListOf<Job>()
    private var answered = false

    fun start() {
      focus.take()
      player.start()
      VoiceCallService.start(context, name)
      jobs += scope.launch {
        if (!link.open()) {
          finish(this@Call, failure = VoiceFailure.Phone)
          return@launch
        }
        request("start") {
          put("kind", if (channel) "channel" else "agent")
          put("serverId", key.serverId)
          put("id", key.id)
        }
      }
      jobs += scope.launch {
        delay(START_LIMIT_MS)
        if (answered) return@launch
        request("end")
        finish(this@Call, failure = VoiceFailure.Timeout)
      }
      jobs += scope.launch {
        while (true) {
          mutableLevel.value = if (player.speaking) player.level else recorder.level
          delay(LEVEL_EVERY_MS)
        }
      }
    }

    fun request(type: String, fill: JSONObject.() -> Unit = {}) {
      link.control(JSONObject().put("type", type).put("call", id).apply(fill).toString())
    }

    fun release() {
      jobs.forEach { it.cancel() }
      jobs.clear()
      recorder.close()
      player.stop()
      focus.release()
      link.close()
      mutableLevel.value = 0f
      VoiceCallService.stop(context)
    }

    private fun lostFocus() {
      scope.launch {
        if (running !== this@Call) return@launch
        request("end")
        finish(this@Call)
      }
    }

    private fun fail(failure: VoiceFailure) {
      scope.launch {
        if (running !== this@Call) return@launch
        request("end")
        finish(this@Call, failure = failure)
      }
    }

    override fun onControl(message: String) {
      val update =
        try {
          JSONObject(message)
        } catch (_: JSONException) {
          return
        }
      if (update.optString("call") != id) return
      scope.launch {
        answered = true
        when (update.optString("type")) {
          "state" -> update(this@Call, update)
          "ended" -> finish(this@Call, error = update.text("error"))
        }
      }
    }

    override fun onReply(generation: Int, position: Int, samples: ShortArray) = player.play(generation, position, samples)

    override fun onFlush(generation: Int) = player.flush(generation)

    override fun onPause() = player.pause(true)

    override fun onResume() = player.pause(false)

    override fun onListen(open: Boolean) = recorder.listen(open)

    override fun onSpeed(percent: Int) = player.speed(percent)

    override fun onClosed() {
      scope.launch { finish(this@Call, failure = VoiceFailure.Phone) }
    }
  }
}
