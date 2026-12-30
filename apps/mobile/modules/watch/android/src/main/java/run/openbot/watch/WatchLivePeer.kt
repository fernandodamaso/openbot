package run.openbot.watch

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.MediaRecorder
import android.util.Log
import java.lang.reflect.Field
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.LockSupport
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import run.openbot.speech.RemoteVoice

private const val TAG = "OpenBotWatchLive"
private const val EVENTS_CHANNEL = "oai-events"
private const val GATHER_LIMIT_MS = 2_000L
private const val MICROPHONE_BACKLOG = RemoteVoice.MICROPHONE_RATE * 6 / 10
private const val REPLY_CHUNK = RemoteVoice.REPLY_RATE * 6 / 100
private const val REPLY_QUIET = RemoteVoice.REPLY_RATE / 2
private const val REPLY_AUDIBLE = 100

class WatchLiveException(message: String) : Exception(message)

private fun loudness(samples: ShortArray): Float {
  if (samples.isEmpty()) return 0f
  var sum = 0.0
  for (sample in samples) sum += sample.toDouble() * sample
  return (sqrt(sum / samples.size) / 32_768 * 4).coerceIn(0.0, 1.0).toFloat()
}

private class Pace {
  private var next = 0L

  fun wait(samples: Int, rate: Int) {
    val now = System.nanoTime()
    if (next == 0L || now - next > MAXIMUM_LAG) next = now
    next += samples * 1_000_000_000L / rate
    while (true) {
      val left = next - System.nanoTime()
      if (left <= 0) return
      LockSupport.parkNanos(left)
      if (Thread.interrupted()) return
    }
  }

  private companion object {
    const val MAXIMUM_LAG = 200_000_000L
  }
}

private class LiveAudio {
  private val waiting = ArrayDeque<ShortArray>()
  private var waitingSamples = 0
  private var offset = 0
  private var chunk = ShortArray(REPLY_CHUNK)
  private var filled = 0
  private var quiet = REPLY_QUIET
  @Volatile var audible = true
    private set
  @Volatile var microphoneLevel = 0f
    private set
  @Volatile var replyLevel = 0f
    private set
  private var listening = false
  private val listener: (ShortArray) -> Unit = ::hear

  @Synchronized
  fun listen(enabled: Boolean) {
    if (enabled == listening) return
    listening = enabled
    if (enabled) {
      RemoteVoice.openMicrophone(listener)
    } else {
      RemoteVoice.closeMicrophone(listener)
      waiting.clear()
      waitingSamples = 0
      offset = 0
      microphoneLevel = 0f
    }
  }

  fun hearReply(enabled: Boolean) {
    if (audible == enabled) return
    audible = enabled
    if (!enabled) RemoteVoice.flush()
  }

  @Synchronized
  private fun hear(samples: ShortArray) {
    if (!listening) return
    waiting.addLast(samples)
    waitingSamples += samples.size
    while (waitingSamples > MICROPHONE_BACKLOG && waiting.size > 1) {
      waitingSamples -= waiting.removeFirst().size - offset
      offset = 0
    }
    microphoneLevel = loudness(samples)
  }

  @Synchronized
  fun fillMicrophone(target: ByteBuffer, bytes: Int) {
    val output = target.duplicate().order(ByteOrder.LITTLE_ENDIAN)
    output.clear()
    repeat(bytes / 2) {
      val frame = waiting.firstOrNull()
      if (frame == null) {
        output.putShort(0)
      } else {
        output.putShort(frame[offset])
        offset += 1
        waitingSamples -= 1
        if (offset >= frame.size) {
          waiting.removeFirst()
          offset = 0
        }
      }
    }
    if (waiting.isEmpty()) microphoneLevel = 0f
  }

  fun playReply(source: ByteBuffer, bytes: Int) {
    val input = source.duplicate().order(ByteOrder.LITTLE_ENDIAN)
    val samples = ShortArray(bytes / 2) { input.short }
    var peak = 0
    for (sample in samples) peak = max(peak, abs(sample.toInt()))
    quiet = if (peak >= REPLY_AUDIBLE) 0 else (quiet + samples.size).coerceAtMost(REPLY_QUIET)
    val plays = audible && quiet < REPLY_QUIET
    replyLevel = if (plays) loudness(samples) else 0f
    if (!plays) {
      if (audible && filled > 0) send(chunk.copyOf(filled))
      filled = 0
      return
    }
    for (sample in samples) {
      chunk[filled] = sample
      filled += 1
      if (filled == chunk.size) {
        send(chunk)
        chunk = ShortArray(REPLY_CHUNK)
        filled = 0
      }
    }
  }

  private fun send(samples: ShortArray) {
    val generation = RemoteVoice.generation
    if (audible && RemoteVoice.accepts(samples.size)) RemoteVoice.send(generation, samples)
  }
}

@SuppressLint("MissingPermission")
private class WatchRecord(private val audio: LiveAudio) :
  AudioRecord(
    MediaRecorder.AudioSource.MIC,
    RemoteVoice.MICROPHONE_RATE,
    AudioFormat.CHANNEL_IN_MONO,
    AudioFormat.ENCODING_PCM_16BIT,
    max(getMinBufferSize(RemoteVoice.MICROPHONE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), 3_200),
  ) {
  private val pace = Pace()

  override fun read(audioBuffer: ByteBuffer, sizeInBytes: Int): Int {
    pace.wait(sizeInBytes / 2, RemoteVoice.MICROPHONE_RATE)
    audio.fillMicrophone(audioBuffer, sizeInBytes)
    return sizeInBytes
  }

  override fun getTimestamp(outTimestamp: AudioTimestamp, timebase: Int): Int = ERROR_INVALID_OPERATION

  override fun stop() = Unit
}

private class WatchTrack(private val audio: LiveAudio) :
  AudioTrack(
    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).build(),
    AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
      .setSampleRate(RemoteVoice.REPLY_RATE)
      .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
      .build(),
    max(getMinBufferSize(RemoteVoice.REPLY_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), 4_800),
    MODE_STREAM,
    AudioManager.AUDIO_SESSION_ID_GENERATE,
  ) {
  private val pace = Pace()

  override fun write(audioData: ByteBuffer, sizeInBytes: Int, writeMode: Int): Int {
    audio.playReply(audioData, sizeInBytes)
    pace.wait(sizeInBytes / 2, RemoteVoice.REPLY_RATE)
    return sizeInBytes
  }

  override fun stop() = Unit
}

private class AudioFields(module: JavaAudioDeviceModule) {
  private val input = value(module, "audioInput")
  private val output = value(module, "audioOutput")
  private val record = field(input.javaClass, "audioRecord", AudioRecord::class.java)
  private val track = field(output.javaClass, "audioTrack", AudioTrack::class.java)

  fun replaceRecord(next: AudioRecord): AudioRecord? = replace(record, input, next) as? AudioRecord

  fun replaceTrack(next: AudioTrack): AudioTrack? = replace(track, output, next) as? AudioTrack

  private fun replace(field: Field, owner: Any, next: Any): Any? {
    val previous = field.get(owner)
    field.set(owner, next)
    return previous
  }

  private fun field(owner: Class<*>, name: String, type: Class<*>): Field =
    owner.getDeclaredField(name).apply {
      if (this.type != type) throw WatchLiveException("$name has the type ${this.type.name}")
      isAccessible = true
    }

  private fun value(module: JavaAudioDeviceModule, name: String): Any =
    JavaAudioDeviceModule::class.java.getDeclaredField(name).apply { isAccessible = true }.get(module)
      ?: throw WatchLiveException("$name is empty")
}

class WatchLivePeer(
  private val context: Context,
  private val onMessage: (String) -> Unit,
  private val onState: (String) -> Unit,
) {
  private val executor = Executors.newSingleThreadScheduledExecutor()
  private val audio = LiveAudio()
  private val replaced = mutableListOf<() -> Unit>()
  private var module: JavaAudioDeviceModule? = null
  private var factory: PeerConnectionFactory? = null
  private var peer: PeerConnection? = null
  private var channel: DataChannel? = null
  private var offered: ((Result<String>) -> Unit)? = null
  private var closed = false
  @Volatile private var lastState = ""

  val levels: Map<String, Float>
    get() = mapOf("microphone" to audio.microphoneLevel, "reply" to audio.replyLevel)

  fun offer(done: (Result<String>) -> Unit) = run {
    offered = done
    RemoteVoice.startLive(this)
    try {
      open()
    } catch (error: Throwable) {
      Log.w(TAG, "The live peer did not open", error)
      answerOffer(Result.failure(WatchLiveException("The live voice of the watch could not start.")))
    }
  }

  fun answer(sdp: String, done: (Result<Unit>) -> Unit) = run {
    val current = peer
    if (closed || current == null) {
      done(Result.failure(WatchLiveException("The live voice of the watch is closed.")))
      return@run
    }
    current.setRemoteDescription(
      object : SetObserver() {
        override fun onSetSuccess() = done(Result.success(Unit))

        override fun onSetFailure(error: String?) = done(Result.failure(WatchLiveException(error ?: "No answer.")))
      },
      SessionDescription(SessionDescription.Type.ANSWER, sdp),
    )
  }

  fun microphone(enabled: Boolean) = run { if (!closed) audio.listen(enabled) }

  fun audible(enabled: Boolean) = run { if (!closed) audio.hearReply(enabled) }

  fun close() {
    run {
      if (closed) return@run
      closed = true
      answerOffer(Result.failure(WatchLiveException("The live voice of the watch is closed.")))
      audio.listen(false)
      channel?.unregisterObserver()
      channel?.close()
      peer?.dispose()
      channel = null
      peer = null
      factory?.dispose()
      factory = null
      module?.release()
      module = null
      synchronized(replaced) { replaced.toList().also { replaced.clear() } }.forEach { it() }
      RemoteVoice.flush()
      RemoteVoice.stopLive(this)
      state("closed")
      executor.shutdown()
    }
  }

  private fun run(task: () -> Unit) {
    try {
      executor.execute(task)
    } catch (error: java.util.concurrent.RejectedExecutionException) {
      Log.w(TAG, "The live peer is closed")
    }
  }

  private fun open() {
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      throw WatchLiveException("The phone has no microphone permission.")
    }
    val audioModule = audioModule()
    module = audioModule
    val connections = factoryOf(audioModule)
    factory = connections
    val connection = connections.createPeerConnection(configuration(), observer())
      ?: throw WatchLiveException("No peer connection.")
    peer = connection
    val source = connections.createAudioSource(plainAudio())
    connection.addTrack(connections.createAudioTrack("openbot-watch", source), listOf("openbot-watch"))
    channel = connection.createDataChannel(EVENTS_CHANNEL, DataChannel.Init()).also { it.registerObserver(events(it)) }
    state("connecting")
    connection.createOffer(
      object : SetObserver() {
        override fun onCreateSuccess(description: SessionDescription) = run {
          if (closed) return@run
          connection.setLocalDescription(
            object : SetObserver() {
              override fun onSetSuccess() {
                executor.schedule({ gathered() }, GATHER_LIMIT_MS, TimeUnit.MILLISECONDS)
              }

              override fun onSetFailure(error: String?) = failOffer(error)
            },
            description,
          )
        }

        override fun onCreateFailure(error: String?) = failOffer(error)
      },
      MediaConstraints(),
    )
  }

  private fun audioModule(): JavaAudioDeviceModule {
    var fields: AudioFields? = null
    val created =
      JavaAudioDeviceModule.builder(context)
        .setInputSampleRate(RemoteVoice.MICROPHONE_RATE)
        .setOutputSampleRate(RemoteVoice.REPLY_RATE)
        .setUseHardwareAcousticEchoCanceler(false)
        .setUseHardwareNoiseSuppressor(false)
        .setUseStereoInput(false)
        .setUseStereoOutput(false)
        .setAudioRecordStateCallback(
          object : JavaAudioDeviceModule.AudioRecordStateCallback {
            override fun onWebRtcAudioRecordStart() {
              replaceAudio {
                val next = WatchRecord(audio)
                val previous = fields?.replaceRecord(next)
                previous?.stop()
                listOfNotNull(previous, next).forEach { record -> keep { record.release() } }
              }
            }

            override fun onWebRtcAudioRecordStop() = Unit
          },
        )
        .setAudioTrackStateCallback(
          object : JavaAudioDeviceModule.AudioTrackStateCallback {
            override fun onWebRtcAudioTrackStart() {
              replaceAudio {
                val next = WatchTrack(audio)
                val previous = fields?.replaceTrack(next)
                previous?.pause()
                listOfNotNull(previous, next).forEach { track -> keep { track.release() } }
              }
            }

            override fun onWebRtcAudioTrackStop() = Unit
          },
        )
        .setAudioRecordErrorCallback(
          object : JavaAudioDeviceModule.AudioRecordErrorCallback {
            override fun onWebRtcAudioRecordInitError(error: String?) = failAudio(error)

            override fun onWebRtcAudioRecordStartError(
              code: JavaAudioDeviceModule.AudioRecordStartErrorCode?,
              error: String?,
            ) = failAudio(error)

            override fun onWebRtcAudioRecordError(error: String?) = failAudio(error)
          },
        )
        .setAudioTrackErrorCallback(
          object : JavaAudioDeviceModule.AudioTrackErrorCallback {
            override fun onWebRtcAudioTrackInitError(error: String?) = failAudio(error)

            override fun onWebRtcAudioTrackStartError(
              code: JavaAudioDeviceModule.AudioTrackStartErrorCode?,
              error: String?,
            ) = failAudio(error)

            override fun onWebRtcAudioTrackError(error: String?) = failAudio(error)
          },
        )
        .createAudioDeviceModule()
    try {
      fields = AudioFields(created)
    } catch (error: Throwable) {
      created.release()
      throw error
    }
    return created
  }

  private fun keep(release: () -> Unit) {
    synchronized(replaced) { replaced.add(release) }
  }

  private fun replaceAudio(replace: () -> Unit) {
    try {
      replace()
    } catch (error: Throwable) {
      failAudio(error.message)
    }
  }

  private fun failAudio(error: String?) {
    Log.w(TAG, "The audio of the live peer failed: $error")
    state("failed")
  }

  private fun factoryOf(audioModule: JavaAudioDeviceModule): PeerConnectionFactory {
    val builder = PeerConnectionFactory.builder().setAudioDeviceModule(audioModule)
    return try {
      builder.createPeerConnectionFactory()
    } catch (error: IllegalStateException) {
      PeerConnectionFactory.initialize(
        PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions(),
      )
      builder.createPeerConnectionFactory()
    }
  }

  private fun configuration(): PeerConnection.RTCConfiguration =
    PeerConnection.RTCConfiguration(emptyList()).apply {
      sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
      bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
    }

  private fun plainAudio(): MediaConstraints =
    MediaConstraints().apply {
      for (name in listOf("googEchoCancellation", "googNoiseSuppression", "googHighpassFilter")) {
        mandatory.add(MediaConstraints.KeyValuePair(name, "false"))
      }
    }

  private fun observer() =
    object : PeerConnection.Observer {
      override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit

      override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit

      override fun onConnectionChange(newState: PeerConnection.PeerConnectionState) {
        when (newState) {
          PeerConnection.PeerConnectionState.CONNECTING -> state("connecting")
          PeerConnection.PeerConnectionState.CONNECTED -> state("connected")
          PeerConnection.PeerConnectionState.FAILED -> state("failed")
          else -> Unit
        }
      }

      override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit

      override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
        if (state == PeerConnection.IceGatheringState.COMPLETE) run { gathered() }
      }

      override fun onIceCandidate(candidate: IceCandidate) = Unit

      override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit

      override fun onAddStream(stream: MediaStream) = Unit

      override fun onRemoveStream(stream: MediaStream) = Unit

      override fun onDataChannel(channel: DataChannel) = Unit

      override fun onRenegotiationNeeded() = Unit
    }

  private fun events(source: DataChannel) =
    object : DataChannel.Observer {
      override fun onBufferedAmountChange(previousAmount: Long) = Unit

      override fun onStateChange() = Unit

      override fun onMessage(buffer: DataChannel.Buffer) {
        if (buffer.binary || source !== channel) return
        val bytes = ByteArray(buffer.data.remaining())
        buffer.data.get(bytes)
        onMessage(bytes.toString(Charsets.UTF_8))
      }
    }

  private fun gathered() {
    val sdp = peer?.localDescription?.description ?: return
    answerOffer(Result.success(sdp))
  }

  private fun failOffer(error: String?) = run {
    Log.w(TAG, "The live offer failed: $error")
    answerOffer(Result.failure(WatchLiveException("The live voice of the watch could not start.")))
  }

  private fun answerOffer(result: Result<String>) {
    val done = offered ?: return
    offered = null
    done(result)
  }

  private fun state(next: String) {
    if (next == lastState || lastState == "closed") return
    lastState = next
    onState(next)
  }

  private abstract class SetObserver : SdpObserver {
    override fun onCreateSuccess(description: SessionDescription) = Unit

    override fun onSetSuccess() = Unit

    override fun onCreateFailure(error: String?) = Unit

    override fun onSetFailure(error: String?) = Unit
  }
}
