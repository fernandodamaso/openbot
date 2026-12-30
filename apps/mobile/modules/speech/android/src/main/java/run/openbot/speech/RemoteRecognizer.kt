package run.openbot.speech

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.annotation.RequiresApi
import java.io.IOException
import java.util.concurrent.LinkedBlockingQueue

private const val KEPT_FRAMES = 100
private const val FINISH_LIMIT_MS = 4_000L
private const val QUICK_END_MS = 500L
private const val QUICK_END_LIMIT = 3
private const val READY_LIMIT_MS = 10_000L

private class AudioPipe {
  private val ends = ParcelFileDescriptor.createPipe()
  private val frames = LinkedBlockingQueue<ByteArray>()
  val source: ParcelFileDescriptor = ends[0]

  init {
    Thread({ write() }, "openbot-speech-pipe").start()
  }

  fun put(frame: ByteArray) {
    frames.put(frame)
  }

  fun finish() {
    frames.put(ByteArray(0))
  }

  fun close() {
    frames.clear()
    finish()
    closeSource()
  }

  fun closeSource() {
    try {
      source.close()
    } catch (error: IOException) {
    }
  }

  private fun write() {
    try {
      ParcelFileDescriptor.AutoCloseOutputStream(ends[1]).use { output ->
        while (true) {
          val frame = frames.take()
          if (frame.isEmpty()) return
          output.write(frame)
        }
      }
    } catch (error: IOException) {
    }
  }
}

internal class RemoteRecognizer(
  private val context: Context,
  private val locale: String?,
  private val onText: (text: String, final: Boolean) -> Unit,
  private val onEnd: (error: String?) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var pipe: AudioPipe? = null
  private var onDevice = false
  private var fellBack = false
  private var heard = false
  private var finishing = false
  private var ended = false
  private var run = 0
  private var openedAt = 0L
  private var ready = false
  private var quickEnds = 0
  private var partial = ""
  private val kept = ArrayDeque<ByteArray>()

  fun start() {
    main.post {
      if (ended) return@post
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        end("service-not-allowed")
        return@post
      }
      onDevice = SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
      if (!onDevice && !SpeechRecognizer.isRecognitionAvailable(context)) {
        end("service-not-allowed")
        return@post
      }
      open()
    }
  }

  fun append(frame: ByteArray) {
    main.post {
      if (ended || finishing) return@post
      if (!heard) {
        kept.addLast(frame)
        if (kept.size > KEPT_FRAMES) kept.removeFirst()
      }
      pipe?.put(frame)
    }
  }

  fun finish() {
    main.post {
      if (ended || finishing) return@post
      finishing = true
      pipe?.finish()
      if (recognizer == null) {
        end(null)
        return@post
      }
      main.postDelayed({ finishWithPartial() }, FINISH_LIMIT_MS)
    }
  }

  fun cancel() {
    main.post {
      if (ended) return@post
      ended = true
      release()
    }
  }

  private fun finishWithPartial() {
    if (ended) return
    commitPartial()
    end(null)
  }

  private fun commitPartial() {
    val text = partial
    partial = ""
    if (text.isNotEmpty()) onText(text, true)
  }

  private fun end(error: String?) {
    if (ended) return
    ended = true
    release()
    onEnd(error)
  }

  private fun release() {
    run += 1
    val current = recognizer
    recognizer = null
    try {
      current?.cancel()
      current?.destroy()
    } catch (error: RuntimeException) {
    }
    pipe?.close()
    pipe = null
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun open() {
    release()
    val own = run
    openedAt = SystemClock.elapsedRealtime()
    ready = false
    try {
      val audio = AudioPipe()
      pipe = audio
      if (!heard) kept.forEach(audio::put)
      val created =
        if (onDevice) SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        else SpeechRecognizer.createSpeechRecognizer(context)
      recognizer = created
      created.setRecognitionListener(listener(own, audio))
      created.startListening(intent(audio))
      main.postDelayed({ if (own == run && !ended && !ready) failed("audio-capture", retries = true) }, READY_LIMIT_MS)
    } catch (error: Exception) {
      failed("audio-capture", retries = true)
    }
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun intent(audio: AudioPipe): Intent =
    Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
      .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      .putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, audio.source)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
      .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RemoteVoice.MICROPHONE_RATE)
      .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
      .apply { if (!locale.isNullOrEmpty()) putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale) }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun listener(own: Int, audio: AudioPipe) =
    object : RecognitionListener {
      private val current: Boolean
        get() = own == run && !ended

      override fun onReadyForSpeech(params: Bundle?) {
        if (current) ready = true
        audio.closeSource()
      }

      override fun onBeginningOfSpeech() = Unit

      override fun onRmsChanged(rmsdB: Float) = Unit

      override fun onBufferReceived(buffer: ByteArray?) = Unit

      override fun onEndOfSpeech() = Unit

      override fun onEvent(eventType: Int, params: Bundle?) = Unit

      override fun onPartialResults(partialResults: Bundle?) {
        if (!current) return
        val text = textOf(partialResults)
        if (text.isEmpty()) return
        words()
        partial = text
        onText(text, false)
      }

      override fun onSegmentResults(segmentResults: Bundle) {
        if (current) settle(textOf(segmentResults))
      }

      override fun onEndOfSegmentedSession() {
        if (current) sessionEnded()
      }

      override fun onResults(results: Bundle?) {
        if (!current) return
        settle(textOf(results))
        sessionEnded()
      }

      override fun onError(error: Int) {
        if (!current) return
        when (error) {
          SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
            commitPartial()
            sessionEnded()
          }
          else -> failed(captureError(error), retries = error != SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS)
        }
      }
    }

  private fun words() {
    heard = true
    quickEnds = 0
    kept.clear()
  }

  private fun settle(text: String) {
    if (text.isEmpty()) {
      commitPartial()
      return
    }
    words()
    partial = ""
    onText(text, true)
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private fun sessionEnded() {
    if (finishing) {
      commitPartial()
      end(null)
      return
    }
    val lasted = SystemClock.elapsedRealtime() - openedAt
    quickEnds = if (lasted < QUICK_END_MS) quickEnds + 1 else 0
    if (quickEnds >= QUICK_END_LIMIT) {
      end("audio-capture")
      return
    }
    kept.clear()
    open()
  }

  private fun failed(error: String, retries: Boolean) {
    if (finishing) {
      finishWithPartial()
      return
    }
    if (retries && onDevice && !heard && !fellBack && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      SpeechRecognizer.isRecognitionAvailable(context)
    ) {
      fellBack = true
      onDevice = false
      open()
      return
    }
    commitPartial()
    end(error)
  }

  private fun textOf(results: Bundle?): String =
    results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()

  private fun captureError(code: Int): String =
    when (code) {
      SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"
      SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "busy"
      SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
      SpeechRecognizer.ERROR_SERVER,
      SpeechRecognizer.ERROR_SERVER_DISCONNECTED,
      SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
      SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE,
      -> "service-not-allowed"
      else -> "audio-capture"
    }
}
