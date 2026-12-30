package run.openbot.mobile.wear.voice

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.PlaybackParams
import android.os.Build
import android.os.SystemClock
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.sqrt

private const val MICROPHONE_RATE = 16_000
private const val MICROPHONE_FRAME = MICROPHONE_RATE / 10
private const val REPLY_RATE = 24_000
private const val PRIME_SAMPLES = REPLY_RATE / 2
private const val PRIME_LIMIT_MS = 400L
private const val START_THRESHOLD = REPLY_RATE / 50
private const val PLAYED_EVERY_MS = 200L
private const val ALIVE_EVERY_MS = 1_000L
private const val ECHO_TAIL_MS = 250L
private const val WAIT_MS = 10L
private const val TAIL_LIMIT_MS = 400L

private val speechAttributes: AudioAttributes =
  AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ASSISTANT)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .build()

private fun loudness(samples: ShortArray): Float {
  var sum = 0.0
  for (sample in samples) sum += sample.toDouble() * sample
  return (sqrt(sqrt(sum / max(samples.size, 1)) / 32_768) * 2).coerceIn(0.0, 1.0).toFloat()
}

class VoicePlayer(private val onPlayed: (generation: Int, samples: Int) -> Unit) {
  private class Chunk(val generation: Int, val position: Int, val samples: ShortArray)

  private val chunks = LinkedBlockingQueue<Chunk>()
  private val primed = ArrayDeque<Chunk>()
  private val lock = Any()
  private var thread: Thread? = null
  @Volatile private var running = false
  @Volatile private var generation = 0
  @Volatile private var speed = 1f
  @Volatile private var paused = false
  @Volatile private var speaksUntil = 0L
  @Volatile var level = 0f
    private set

  val speaking: Boolean
    get() = SystemClock.elapsedRealtime() < speaksUntil

  fun start() {
    if (running) return
    running = true
    thread = Thread({ run() }, "openbot-voice-play").apply { start() }
  }

  fun stop() {
    running = false
    thread?.interrupt()
    thread = null
  }

  fun play(generation: Int, position: Int, samples: ShortArray) {
    synchronized(lock) {
      if (generation != this.generation) return
      speaksUntil = SystemClock.elapsedRealtime() + ECHO_TAIL_MS
      chunks.put(Chunk(generation, position, samples))
    }
  }

  fun flush(next: Int) {
    synchronized(lock) {
      generation = next
      paused = false
      chunks.clear()
    }
  }

  fun pause(active: Boolean) {
    paused = active
  }

  fun speed(percent: Int) {
    speed = (percent / 100f).coerceIn(0.5f, 3f)
  }

  private fun createTrack(): AudioTrack {
    val minimum = AudioTrack.getMinBufferSize(REPLY_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    return AudioTrack.Builder()
      .setAudioAttributes(speechAttributes)
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(REPLY_RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build(),
      )
      .setBufferSizeInBytes(minimum * 2)
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
      .also { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) it.setStartThresholdInFrames(START_THRESHOLD) }
  }

  private fun run() {
    val track = createTrack()
    var shown = generation
    var written = 0
    var end = 0
    var waitingSince = 0L
    var playing = false
    var trackSpeed = 1f
    var trackPaused = false
    var reported = 0
    var reportedAt = 0L
    var lastHead = 0
    var movedAt = 0L

    fun head(): Int = track.playbackHeadPosition

    fun follow() {
      val next = speed
      if (next != trackSpeed) {
        trackSpeed = next
        track.playbackParams = PlaybackParams().setSpeed(next).setPitch(1f)
      }
      if (paused != trackPaused) {
        trackPaused = paused
        if (trackPaused) track.pause() else if (playing) track.play()
      }
      val now = SystemClock.elapsedRealtime()
      val left = max(0, written - head())
      if (playing && left > 0 && !trackPaused) speaksUntil = now + ECHO_TAIL_MS
      val samples = max(reported, end - left)
      val moved = samples != reported
      val finished = moved && left == 0
      if (finished || now - reportedAt >= if (moved) PLAYED_EVERY_MS else ALIVE_EVERY_MS) {
        reported = samples
        reportedAt = now
        onPlayed(shown, samples)
      }
    }

    fun restart() {
      shown = generation
      track.pause()
      track.flush()
      primed.clear()
      written = 0
      end = 0
      reported = 0
      reportedAt = 0L
      playing = false
      trackPaused = false
      speaksUntil = 0L
      level = 0f
    }

    fun write(chunk: Chunk) {
      level = loudness(chunk.samples)
      var offset = 0
      while (running && shown == generation && offset < chunk.samples.size) {
        val count = track.write(chunk.samples, offset, chunk.samples.size - offset, AudioTrack.WRITE_NON_BLOCKING)
        if (count < 0) return
        written += count
        offset += count
        end = chunk.position + offset
        follow()
        if (count == 0) Thread.sleep(WAIT_MS)
      }
    }

    try {
      while (running) {
        if (shown != generation) restart()
        val chunk = chunks.poll(WAIT_MS, TimeUnit.MILLISECONDS)
        if (chunk != null && chunk.generation == shown) {
          if (playing) {
            write(chunk)
          } else {
            if (primed.isEmpty()) waitingSince = SystemClock.elapsedRealtime()
            primed.addLast(chunk)
          }
        }
        val waited = SystemClock.elapsedRealtime() - waitingSince
        if (primed.isNotEmpty()) speaksUntil = SystemClock.elapsedRealtime() + ECHO_TAIL_MS
        if (primed.isNotEmpty() && !paused && (primed.sumOf { it.samples.size } >= PRIME_SAMPLES || waited >= PRIME_LIMIT_MS)) {
          playing = true
          track.play()
          while (primed.isNotEmpty()) write(primed.removeFirst())
        }
        val now = SystemClock.elapsedRealtime()
        if (head() != lastHead || paused || chunks.isNotEmpty()) {
          lastHead = head()
          movedAt = now
        } else if (playing && now - movedAt >= TAIL_LIMIT_MS) {
          written = lastHead
        }
        follow()
        if (playing && chunks.isEmpty() && head() >= written) {
          playing = false
          level = 0f
        }
      }
    } catch (_: InterruptedException) {
      running = false
    } finally {
      track.pause()
      track.release()
    }
  }
}

class VoiceRecorder(
  private val muted: () -> Boolean,
  private val onBlock: (ByteArray) -> Unit,
  private val onFailed: () -> Unit,
) {
  private var session = 0
  private var closed = false
  @Volatile private var current = 0
  @Volatile var level = 0f
    private set

  @Synchronized
  fun listen(open: Boolean) {
    if (open == (current != 0) || (open && closed)) return
    if (!open) {
      current = 0
      level = 0f
      return
    }
    session += 1
    val own = session
    current = own
    Thread({ record(own) }, "openbot-voice-record").start()
  }

  @Synchronized
  fun close() {
    closed = true
    listen(false)
  }

  @SuppressLint("MissingPermission")
  private fun record(own: Int) {
    val minimum =
      AudioRecord.getMinBufferSize(MICROPHONE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    val record =
      AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION,
        MICROPHONE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        max(minimum, MICROPHONE_FRAME * 2 * 4),
      )
    try {
      check(record.state == AudioRecord.STATE_INITIALIZED)
      record.startRecording()
      val encoder = WatchVoiceEncoder()
      val frame = ShortArray(MICROPHONE_FRAME)
      while (own == current) {
        var filled = 0
        while (filled < frame.size && own == current) {
          val count = record.read(frame, filled, frame.size - filled, AudioRecord.READ_BLOCKING)
          check(count >= 0)
          filled += count
        }
        if (own != current) break
        if (muted()) {
          level = 0f
          continue
        }
        level = loudness(frame)
        onBlock(encoder.encode(frame))
      }
      record.stop()
    } catch (_: IllegalStateException) {
      if (own == current) onFailed()
    } finally {
      record.release()
    }
  }
}

class VoiceFocus(context: Context, private val onLost: () -> Unit) {
  private val audio = context.getSystemService(AudioManager::class.java)
  private val request =
    AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
      .setAudioAttributes(speechAttributes)
      .setOnAudioFocusChangeListener { change -> if (change == AudioManager.AUDIOFOCUS_LOSS) onLost() }
      .build()

  fun take() {
    audio.requestAudioFocus(request)
  }

  fun release() {
    audio.abandonAudioFocusRequest(request)
  }
}
