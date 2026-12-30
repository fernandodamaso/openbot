package run.openbot.speech

import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

private const val CHUNK_SAMPLES = RemoteVoice.REPLY_RATE / 10
private const val STALL_NANOS = 5_000_000_000L
private const val ROOM_WAIT_MS = 10L
private const val KERNEL_PHASES = 256
private const val KERNEL_ZEROS = 12

private class RemotePart(val id: String, val end: Int, val generation: Int)

internal class RemotePlayer(
  private val isCurrent: (Int) -> Boolean,
  private val isPaused: () -> Boolean,
  private val onStart: (String) -> Unit,
  private val onDone: (String) -> Unit,
) {
  private val parts = ArrayDeque<RemotePart>()
  private var lastPlayed = 0
  private var movedAt = 0L

  val busy: Boolean
    get() = parts.isNotEmpty()

  fun write(id: String, samples: FloatArray, sampleRate: Int, own: Int) {
    val generation = RemoteVoice.generation
    if (!isCurrent(own)) return
    dropStale()
    val audio = remoteSamples(samples, sampleRate)
    val part = RemotePart(id, RemoteVoice.sent + audio.size, own)
    val first = parts.isEmpty()
    parts.addLast(part)
    if (first) startPart(part)
    var offset = 0
    while (offset < audio.size && isCurrent(own) && RemoteVoice.routed) {
      val end = min(offset + CHUNK_SAMPLES, audio.size)
      if (!RemoteVoice.accepts(end - offset)) {
        Thread.sleep(ROOM_WAIT_MS)
        advance()
        if (part !in parts) return
        continue
      }
      if (!RemoteVoice.send(generation, audio.copyOfRange(offset, end))) return
      offset = end
    }
  }

  fun advance() {
    dropStale()
    if (parts.isEmpty()) return
    val now = System.nanoTime()
    val played = RemoteVoice.played
    if (played != lastPlayed || isPaused()) {
      lastPlayed = played
      movedAt = now
    }
    while (true) {
      val first = parts.firstOrNull() ?: return
      if (played < first.end && now - movedAt <= STALL_NANOS) return
      parts.removeFirst()
      movedAt = now
      onDone(first.id)
      parts.firstOrNull()?.let(::startPart)
    }
  }

  private fun startPart(part: RemotePart) {
    movedAt = System.nanoTime()
    onStart(part.id)
  }

  private fun dropStale() {
    val first = parts.firstOrNull() ?: return
    if (!RemoteVoice.routed || !isCurrent(first.generation)) parts.clear()
  }
}

internal fun remoteSamples(samples: FloatArray, sampleRate: Int): ShortArray {
  val audio = if (sampleRate == RemoteVoice.REPLY_RATE) samples else resampled(samples, sampleRate, RemoteVoice.REPLY_RATE)
  return ShortArray(audio.size) { (max(-1f, min(1f, audio[it])) * 32_767).toInt().toShort() }
}

private fun resampled(samples: FloatArray, from: Int, to: Int): FloatArray {
  if (samples.isEmpty() || from <= 0) return FloatArray(0)
  val step = from.toDouble() / to
  val cutoff = min(1.0, to.toDouble() / from)
  val reach = ceil(KERNEL_ZEROS / cutoff).toInt()
  val taps = 2 * reach
  val kernel = FloatArray((KERNEL_PHASES + 1) * taps)
  for (phase in 0..KERNEL_PHASES) {
    var sum = 0.0
    for (tap in 0 until taps) {
      val distance = tap - reach + 1 - phase.toDouble() / KERNEL_PHASES
      val angle = PI * distance * cutoff
      val sinc = if (distance == 0.0) 1.0 else sin(angle) / angle
      val window = 0.5 + 0.5 * cos(PI * max(-1.0, min(1.0, distance / reach)))
      kernel[phase * taps + tap] = (sinc * window).toFloat()
      sum += sinc * window
    }
    for (tap in 0 until taps) kernel[phase * taps + tap] = (kernel[phase * taps + tap] / sum).toFloat()
  }
  return FloatArray((samples.size / step).toInt()) { index ->
    val position = index * step
    val base = floor(position).toInt()
    val row = Math.round((position - base) * KERNEL_PHASES).toInt() * taps
    var value = 0f
    for (tap in 0 until taps) {
      val at = base + tap - reach + 1
      if (at in samples.indices) value += samples[at] * kernel[row + tap]
    }
    value
  }
}
