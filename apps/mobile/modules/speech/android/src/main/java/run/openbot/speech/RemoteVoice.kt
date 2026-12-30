package run.openbot.speech

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.max

interface RemoteVoiceDevice {
  fun listen(open: Boolean)
  fun reply(generation: Int, position: Int, samples: ShortArray)
  fun flush(generation: Int)
  fun pause()
  fun resume()
  fun speed(percent: Int)
}

object RemoteVoice {
  const val MICROPHONE_RATE = 16_000
  const val REPLY_RATE = 24_000
  private const val MAXIMUM_LEAD = 8 * REPLY_RATE

  private val lock = Any()
  private var device: RemoteVoiceDevice? = null
  private var consumer: ((ShortArray) -> Unit)? = null
  private var number = 0
  private var sentSamples = 0
  private var playedSamples = 0
  private var speedPercent = 100
  private var liveOwner: Any? = null

  @Volatile var routed = false
    private set

  val generation: Int
    get() = synchronized(lock) { number }

  val sent: Int
    get() = synchronized(lock) { sentSamples }

  val played: Int
    get() = synchronized(lock) { playedSamples }

  fun route(active: Boolean) {
    routed = active
    if (!active) flush()
  }

  fun connect(next: RemoteVoiceDevice) {
    synchronized(lock) {
      device = next
      newGeneration()
      next.flush(number)
      next.speed(if (liveOwner != null) 100 else speedPercent)
      next.listen(consumer != null)
    }
  }

  fun disconnect(previous: RemoteVoiceDevice) {
    synchronized(lock) {
      if (device !== previous) return
      device = null
      newGeneration()
    }
  }

  fun openMicrophone(listener: (ShortArray) -> Unit) {
    synchronized(lock) {
      consumer = listener
      device?.listen(true)
    }
  }

  fun closeMicrophone(listener: (ShortArray) -> Unit) {
    synchronized(lock) {
      if (consumer !== listener) return
      consumer = null
      device?.listen(false)
    }
  }

  fun microphone(samples: ShortArray) {
    synchronized(lock) { consumer }?.invoke(samples)
  }

  fun heard(generation: Int, samples: Int) {
    synchronized(lock) {
      if (generation == number) playedSamples = max(playedSamples, samples)
    }
  }

  fun accepts(count: Int): Boolean =
    synchronized(lock) { sentSamples + count - playedSamples <= MAXIMUM_LEAD }

  fun send(generation: Int, samples: ShortArray): Boolean =
    synchronized(lock) {
      if (generation != number) return false
      device?.reply(number, sentSamples, samples)
      sentSamples += samples.size
      true
    }

  fun flush() {
    synchronized(lock) {
      newGeneration()
      device?.flush(number)
    }
  }

  fun pause() {
    synchronized(lock) { device?.pause() }
  }

  fun resume() {
    synchronized(lock) { device?.resume() }
  }

  fun speed(value: Float) {
    synchronized(lock) {
      speedPercent = Math.round(value * 100)
      if (liveOwner == null) device?.speed(speedPercent)
    }
  }

  fun startLive(owner: Any) {
    synchronized(lock) {
      liveOwner = owner
      device?.speed(100)
    }
  }

  fun stopLive(owner: Any) {
    synchronized(lock) {
      if (liveOwner !== owner) return
      liveOwner = null
      device?.speed(speedPercent)
    }
  }

  private fun newGeneration() {
    number += 1
    sentSamples = 0
    playedSamples = 0
  }
}

internal class RemoteMicrophone : ExternalMicrophone {
  private val frames = LinkedBlockingQueue<ShortArray>()
  private val listener: (ShortArray) -> Unit = { frames.put(it) }
  private var frame = ShortArray(0)
  private var offset = 0
  @Volatile private var open = false

  override fun start() {
    open = true
    RemoteVoice.openMicrophone(listener)
  }

  override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
    if (!open) return -1
    if (this.offset >= frame.size) {
      frame = frames.poll(READ_WAIT_MS, TimeUnit.MILLISECONDS) ?: return if (open) 0 else -1
      this.offset = 0
    }
    val count = minOf(length / 2, frame.size - this.offset)
    for (index in 0 until count) {
      val value = frame[this.offset + index].toInt()
      buffer[offset + index * 2] = value.toByte()
      buffer[offset + index * 2 + 1] = (value shr 8).toByte()
    }
    this.offset += count
    return count * 2
  }

  override fun stop() {
    if (!open) return
    open = false
    RemoteVoice.closeMicrophone(listener)
    frames.clear()
  }

  private companion object {
    const val READ_WAIT_MS = 100L
  }
}
