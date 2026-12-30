package run.openbot.watch

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.TaskCompletionSource
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.EOFException
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingDeque
import java.util.concurrent.TimeUnit
import run.openbot.car.HeadlessReact
import run.openbot.speech.RemoteVoice
import run.openbot.speech.RemoteVoiceDevice

object WatchVoiceLink {
  const val CHANNEL_PATH = "/openbot/watch/voice"
  const val HOLD_PATH = "/openbot/watch/voice/hold"
  private const val SILENCE_LIMIT_MS = 10_000L
  private const val CHECK_MS = 1_000L
  private const val HOLD_LIMIT_MS = 20_000L
  private const val OPEN_LIMIT_MS = 10_000L
  private const val CLOSE_DELAY_MS = 1_000L
  private const val WAITING_LIMIT = 32
  private const val TAG = "OpenBotWatchVoice"

  private val lock = Any()
  private val main = Handler(Looper.getMainLooper())
  private var current: Link? = null
  private var owner: Any? = null
  private var onMessage: ((String) -> Unit)? = null
  private var onClosed: (() -> Unit)? = null
  private val waiting = ArrayDeque<String>()
  private val holds = mutableSetOf<TaskCompletionSource<ByteArray>>()

  fun listen(owner: Any, message: (String) -> Unit, closed: () -> Unit) {
    val pending = synchronized(lock) {
      this.owner = owner
      onMessage = message
      onClosed = closed
      waiting.toList().also { waiting.clear() }
    }
    pending.forEach(message)
  }

  fun stopListening(owner: Any) {
    synchronized(lock) {
      if (this.owner !== owner) return
      this.owner = null
      onMessage = null
      onClosed = null
    }
  }

  fun opened(context: Context, channel: ChannelClient.Channel) {
    if (channel.path != CHANNEL_PATH) return
    val application = context.applicationContext
    val next = Link(application, channel)
    val previous = synchronized(lock) {
      waiting.clear()
      current.also { current = next }
    }
    previous?.end(notify = false)
    HeadlessReact.watchConnected(application)
    next.start()
  }

  fun closed(channel: ChannelClient.Channel) {
    synchronized(lock) { current }?.takeIf { it.channel == channel }?.end(notify = true)
  }

  fun hold(): Task<ByteArray> {
    val source = TaskCompletionSource<ByteArray>()
    synchronized(lock) { holds.add(source) }
    main.postDelayed({ release(source) }, HOLD_LIMIT_MS)
    return source.task
  }

  fun send(message: String) {
    synchronized(lock) { current }?.control(message)
  }

  fun close() {
    synchronized(lock) { current }?.finish()
  }

  private fun release(source: TaskCompletionSource<ByteArray>) {
    synchronized(lock) { holds.remove(source) }
    source.trySetResult(ByteArray(0))
  }

  private fun receive(link: Link, message: String) {
    val listener = synchronized(lock) {
      if (current !== link) return
      if (onMessage == null) {
        waiting.addLast(message)
        if (waiting.size > WAITING_LIMIT) waiting.removeFirst()
      }
      onMessage
    }
    listener?.invoke(message)
  }

  private fun ended(link: Link, notify: Boolean) {
    val last = synchronized(lock) {
      val last = current === link
      if (last) {
        current = null
        waiting.clear()
      }
      last
    }
    if (notify) synchronized(lock) { onClosed }?.invoke()
    if (!last) return
    HeadlessReact.watchDisconnected()
    synchronized(lock) { holds.toList() }.forEach(::release)
  }

  private class Link(context: Context, val channel: ChannelClient.Channel) : RemoteVoiceDevice {
    private val client = Wearable.getChannelClient(context)
    private val frames = LinkedBlockingDeque<ByteArray>()
    private val encoder = WatchVoiceEncoder()
    private val awake =
      context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "openbot:watch-voice")
        .apply { setReferenceCounted(false) }
    @Volatile private var heardAt = SystemClock.elapsedRealtime()
    @Volatile private var over = false

    @Suppress("WakelockTimeout")
    fun start() {
      awake.acquire()
      RemoteVoice.connect(this)
      Thread({ read() }, "openbot-watch-voice-read").start()
      Thread({ write() }, "openbot-watch-voice-write").start()
      main.postDelayed(::check, CHECK_MS)
    }

    fun control(message: String) {
      put(WatchVoiceFrame.CONTROL, message.toByteArray(Charsets.UTF_8))
    }

    fun finish() {
      frames.put(ByteArray(0))
    }

    fun end(notify: Boolean) {
      synchronized(this) {
        if (over) return
        over = true
      }
      RemoteVoice.disconnect(this)
      finish()
      main.postDelayed({ client.close(channel) }, CLOSE_DELAY_MS)
      if (awake.isHeld) awake.release()
      ended(this, notify)
    }

    override fun listen(open: Boolean) = put(WatchVoiceFrame.LISTEN, byteArrayOf(if (open) 1 else 0))

    override fun reply(generation: Int, position: Int, samples: ShortArray) {
      val block = encoder.encode(samples)
      put(WatchVoiceFrame.REPLY, numbers(8 + block.size) { putInt(generation).putInt(position).put(block) })
    }

    override fun flush(generation: Int) {
      frames.removeAll { it.isNotEmpty() && it[0].toInt() == WatchVoiceFrame.REPLY }
      put(WatchVoiceFrame.FLUSH, numbers(4) { putInt(generation) })
    }

    override fun pause() = put(WatchVoiceFrame.PAUSE, ByteArray(0))

    override fun resume() = put(WatchVoiceFrame.RESUME, ByteArray(0))

    override fun speed(percent: Int) = put(WatchVoiceFrame.SPEED, numbers(2) { putShort(percent.toShort()) })

    private fun numbers(size: Int, fill: ByteBuffer.() -> Unit): ByteArray =
      ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN).apply(fill).array()

    private fun put(tag: Int, body: ByteArray) {
      if (!over) frames.put(byteArrayOf(tag.toByte()) + body)
    }

    private fun check() {
      if (over) return
      if (SystemClock.elapsedRealtime() - heardAt > SILENCE_LIMIT_MS) {
        Log.w(TAG, "The watch is silent, the call ends")
        end(notify = true)
        return
      }
      main.postDelayed(::check, CHECK_MS)
    }

    private fun write() {
      try {
        val stream = Tasks.await(client.getOutputStream(channel), OPEN_LIMIT_MS, TimeUnit.MILLISECONDS)
        BufferedOutputStream(stream).use { output ->
          while (true) {
            val frame = frames.take()
            if (frame.isEmpty()) break
            output.write(numbers(4) { putInt(frame.size) })
            output.write(frame)
            if (frames.isEmpty()) output.flush()
          }
        }
        end(notify = false)
      } catch (error: Exception) {
        if (!over) Log.w(TAG, "The voice link did not write", error)
        end(notify = true)
      }
    }

    private fun read() {
      try {
        val stream = Tasks.await(client.getInputStream(channel), OPEN_LIMIT_MS, TimeUnit.MILLISECONDS)
        DataInputStream(stream.buffered()).use { input ->
          while (!over) {
            val length = Integer.reverseBytes(input.readInt())
            if (length !in 1..WatchVoiceFrame.LENGTH_LIMIT) throw IOException("The frame length is $length")
            val frame = ByteArray(length)
            input.readFully(frame)
            heardAt = SystemClock.elapsedRealtime()
            handle(frame)
          }
        }
      } catch (error: EOFException) {
        end(notify = true)
      } catch (error: Exception) {
        if (!over) Log.w(TAG, "The voice link did not read", error)
        end(notify = true)
      }
    }

    private fun handle(frame: ByteArray) {
      when (frame[0].toInt()) {
        WatchVoiceFrame.CONTROL -> receive(this, String(frame, 1, frame.size - 1, Charsets.UTF_8))
        WatchVoiceFrame.MICROPHONE -> WatchVoiceDecoder.decode(frame, 1)?.let(RemoteVoice::microphone)
        WatchVoiceFrame.PLAYED -> {
          if (frame.size < 9) return
          val body = ByteBuffer.wrap(frame, 1, 8).order(ByteOrder.LITTLE_ENDIAN)
          RemoteVoice.heard(body.int, body.int)
        }
      }
    }
  }
}
