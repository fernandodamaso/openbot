package run.openbot.mobile.wear.voice

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull
import run.openbot.mobile.wear.link.PhoneLink

interface VoiceLinkListener {
  fun onControl(message: String)

  fun onReply(generation: Int, position: Int, samples: ShortArray)

  fun onFlush(generation: Int)

  fun onPause()

  fun onResume()

  fun onListen(open: Boolean)

  fun onSpeed(percent: Int)

  fun onClosed()
}

class VoiceLink(context: Context, private val listener: VoiceLinkListener) {
  private companion object {
    const val CHANNEL_PATH = "/openbot/watch/voice"
    const val HOLD_PATH = "/openbot/watch/voice/hold"
    const val HOLD_EVERY_MS = 15_000L
    const val OPEN_LIMIT_MS = 10_000L
    const val CLOSE_DELAY_MS = 1_000L
  }

  private val application = context.applicationContext
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val client = Wearable.getChannelClient(application)
  private val messages = Wearable.getMessageClient(application)
  private val frames = LinkedBlockingQueue<ByteArray>()
  @Volatile private var channel: ChannelClient.Channel? = null
  @Volatile private var over = false

  suspend fun open(): Boolean {
    val opened =
      withTimeoutOrNull(OPEN_LIMIT_MS) {
        runCatching {
          val node = PhoneLink(application).nearbyPhone() ?: return@runCatching null
          hold(node.id)
          client.openChannel(node.id, CHANNEL_PATH).await()
        }.getOrNull()
      }
    if (opened == null || over) {
      opened?.let(client::close)
      scope.cancel()
      return false
    }
    channel = opened
    Thread({ read(opened) }, "openbot-voice-read").start()
    Thread({ write(opened) }, "openbot-voice-write").start()
    return true
  }

  fun control(message: String) = put(WatchVoiceFrame.CONTROL, message.toByteArray(Charsets.UTF_8))

  fun microphone(block: ByteArray) = put(WatchVoiceFrame.MICROPHONE, block)

  fun played(generation: Int, samples: Int) =
    put(WatchVoiceFrame.PLAYED, numbers(8) { putInt(generation).putInt(samples) })

  fun close() {
    synchronized(this) {
      if (over) return
      over = true
    }
    frames.put(ByteArray(0))
    val opened = channel
    if (opened == null) {
      scope.cancel()
      return
    }
    scope.launch {
      delay(CLOSE_DELAY_MS)
      runCatching { client.close(opened).await() }
      scope.cancel()
    }
  }

  private fun lost() {
    if (over) return
    close()
    listener.onClosed()
  }

  private fun hold(node: String) {
    scope.launch {
      while (isActive && !over) {
        runCatching { messages.sendRequest(node, HOLD_PATH, ByteArray(0)) }
        delay(HOLD_EVERY_MS)
      }
    }
  }

  private fun numbers(size: Int, fill: ByteBuffer.() -> Unit): ByteArray =
    ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN).apply(fill).array()

  private fun put(tag: Int, body: ByteArray) {
    if (!over) frames.put(byteArrayOf(tag.toByte()) + body)
  }

  private fun write(opened: ChannelClient.Channel) {
    try {
      val stream = Tasks.await(client.getOutputStream(opened), OPEN_LIMIT_MS, TimeUnit.MILLISECONDS)
      BufferedOutputStream(stream).use { output ->
        while (true) {
          val frame = frames.take()
          if (frame.isEmpty()) break
          output.write(numbers(4) { putInt(frame.size) })
          output.write(frame)
          if (frames.isEmpty()) output.flush()
        }
      }
    } catch (_: Exception) {
      lost()
    }
  }

  private fun read(opened: ChannelClient.Channel) {
    try {
      val stream = Tasks.await(client.getInputStream(opened), OPEN_LIMIT_MS, TimeUnit.MILLISECONDS)
      DataInputStream(stream.buffered()).use { input ->
        while (!over) {
          val length = Integer.reverseBytes(input.readInt())
          if (length !in 1..WatchVoiceFrame.LENGTH_LIMIT) throw IOException("The frame length is $length")
          val frame = ByteArray(length)
          input.readFully(frame)
          if (!over) handle(frame)
        }
      }
    } catch (_: Exception) {
      lost()
    }
  }

  private fun handle(frame: ByteArray) {
    val body = ByteBuffer.wrap(frame, 1, frame.size - 1).order(ByteOrder.LITTLE_ENDIAN)
    when (frame[0].toInt()) {
      WatchVoiceFrame.CONTROL -> listener.onControl(String(frame, 1, frame.size - 1, Charsets.UTF_8))
      WatchVoiceFrame.REPLY -> {
        if (body.remaining() < 8) return
        val generation = body.int
        val position = body.int
        WatchVoiceDecoder.decode(frame, 9)?.let { listener.onReply(generation, position, it) }
      }
      WatchVoiceFrame.FLUSH -> if (body.remaining() >= 4) listener.onFlush(body.int)
      WatchVoiceFrame.PAUSE -> listener.onPause()
      WatchVoiceFrame.RESUME -> listener.onResume()
      WatchVoiceFrame.LISTEN -> if (body.hasRemaining()) listener.onListen(body.get().toInt() != 0)
      WatchVoiceFrame.SPEED -> if (body.remaining() >= 2) listener.onSpeed(body.short.toInt() and 0xffff)
    }
  }
}
