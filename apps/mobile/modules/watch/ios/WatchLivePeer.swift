import AudioToolbox
import Foundation
import OpenBotSpeech
import WebRTC

enum WatchLiveError: Error {
  case noPeer
  case noOffer
}

final class WatchLivePeer: NSObject, @unchecked Sendable {
  private static let eventsChannel = "oai-events"
  private static let gatheringLimit: TimeInterval = 2

  private let queue = DispatchQueue(label: "run.openbot.watch.live", qos: .userInitiated)
  private let device = WatchLiveAudioDevice()
  private let factory: RTCPeerConnectionFactory
  private let onMessage: (String) -> Void
  private let onState: (String) -> Void
  private var peer: RTCPeerConnection?
  private var channel: RTCDataChannel?
  private var track: RTCAudioTrack?
  private var offered: ((Result<String, Error>) -> Void)?
  private var state: String?

  init(onMessage: @escaping (String) -> Void, onState: @escaping (String) -> Void) {
    self.onMessage = onMessage
    self.onState = onState
    factory = RTCPeerConnectionFactory(encoderFactory: nil, decoderFactory: nil, audioDevice: device)
    super.init()
  }

  func offer(_ completion: @escaping (Result<String, Error>) -> Void) {
    queue.async { [self] in
      let configuration = RTCConfiguration()
      configuration.sdpSemantics = .unifiedPlan
      let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
      guard let peer = factory.peerConnection(with: configuration, constraints: constraints, delegate: self) else {
        completion(.failure(WatchLiveError.noPeer))
        return
      }
      self.peer = peer
      offered = completion
      let source = factory.audioSource(
        with: RTCMediaConstraints(
          mandatoryConstraints: ["googEchoCancellation": "false", "googAutoGainControl": "true"],
          optionalConstraints: nil))
      let track = factory.audioTrack(with: source, trackId: "watch-microphone")
      self.track = track
      peer.add(track, streamIds: ["watch"])
      channel = peer.dataChannel(forLabel: Self.eventsChannel, configuration: RTCDataChannelConfiguration())
      channel?.delegate = self
      peer.offer(for: constraints) { [self] description, error in
        queue.async { [self] in
          guard let description, self.peer === peer else {
            finishOffer(.failure(error ?? WatchLiveError.noOffer))
            return
          }
          peer.setLocalDescription(description) { [self] error in
            queue.async { [self] in
              if let error {
                finishOffer(.failure(error))
                return
              }
              if peer.iceGatheringState == .complete { finishGathering() }
              queue.asyncAfter(deadline: .now() + Self.gatheringLimit) { [self] in finishGathering() }
            }
          }
        }
      }
    }
  }

  func answer(_ sdp: String, _ completion: @escaping (Error?) -> Void) {
    queue.async { [self] in
      guard let peer else {
        completion(WatchLiveError.noPeer)
        return
      }
      peer.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp), completionHandler: completion)
    }
  }

  func setMicrophone(_ enabled: Bool) {
    queue.async { [self] in track?.isEnabled = enabled }
    device.setMicrophone(enabled)
  }

  func setAudible(_ audible: Bool) {
    device.setAudible(audible)
  }

  var levels: (microphone: Double, reply: Double) { device.levels }

  func close() {
    queue.async { [self] in
      finishOffer(.failure(WatchLiveError.noPeer))
      channel?.delegate = nil
      channel?.close()
      channel = nil
      peer?.delegate = nil
      peer?.close()
      peer = nil
      track = nil
      device.shutDown()
    }
  }

  private func finishGathering() {
    guard offered != nil else { return }
    guard let sdp = peer?.localDescription?.sdp else {
      finishOffer(.failure(WatchLiveError.noOffer))
      return
    }
    finishOffer(.success(sdp))
  }

  private func finishOffer(_ result: Result<String, Error>) {
    let completion = offered
    offered = nil
    completion?(result)
  }

  private func report(_ next: String) {
    guard peer != nil, state != next else { return }
    state = next
    watchVoiceLog.notice("GPT live peer: \(next, privacy: .public)")
    onState(next)
  }
}

extension WatchLivePeer: RTCPeerConnectionDelegate {
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
    queue.async { [self] in
      switch newState {
      case .connecting: report("connecting")
      case .connected: report("connected")
      case .failed: report("failed")
      case .closed: report("closed")
      default: break
      }
    }
  }

  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {
    guard newState == .complete else { return }
    queue.async { [self] in finishGathering() }
  }

  func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
  func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
  func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}

extension WatchLivePeer: RTCDataChannelDelegate {
  func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {}

  func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
    guard let text = String(data: buffer.data, encoding: .utf8) else { return }
    queue.async { [self] in
      if peer != nil { onMessage(text) }
    }
  }
}

final class WatchLiveAudioDevice: NSObject, RTCAudioDevice, @unchecked Sendable {
  private static let period = 0.01
  private static let microphoneFrames = Int(RemoteVoice.microphoneRate * period)
  private static let replyFrames = Int(RemoteVoice.replyRate * period)
  private static let microphoneBacklog = Int(RemoteVoice.microphoneRate) * 2
  private static let microphonePrebuffer = Int(RemoteVoice.microphoneRate) / 4
  private static let replyChunk = Int(RemoteVoice.replyRate) / 10
  private static let audiblePeak: Int16 = 100
  private static let quietTail = Int(RemoteVoice.replyRate) * 6 / 10

  private let lock = NSLock()
  private var delegate: RTCAudioDeviceDelegate?
  private var playoutReady = false
  private var recordingReady = false
  private var playing = false
  private var recording = false
  private var clock = 0
  private var microphoneToken: Int?
  private var microphone: [Int16] = []
  private var microphoneFilled = false
  private var microphoneEnabled = true
  private var microphoneLevel = 0.0
  private var audible = true
  private var generation: UInt32?
  private var position = 0
  private var chunk: [Int16] = []
  private var quiet = WatchLiveAudioDevice.quietTail
  private var replyLevel = 0.0

  private func locked<Value>(_ work: () -> Value) -> Value {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  var deviceInputSampleRate: Double { RemoteVoice.microphoneRate }
  var inputIOBufferDuration: TimeInterval { Self.period }
  var inputNumberOfChannels: Int { 1 }
  var inputLatency: TimeInterval { 0.1 }
  var deviceOutputSampleRate: Double { RemoteVoice.replyRate }
  var outputIOBufferDuration: TimeInterval { Self.period }
  var outputNumberOfChannels: Int { 1 }
  var outputLatency: TimeInterval { 0.2 }

  var isInitialized: Bool { locked { delegate != nil } }
  var isPlayoutInitialized: Bool { locked { playoutReady } }
  var isPlaying: Bool { locked { playing } }
  var isRecordingInitialized: Bool { locked { recordingReady } }
  var isRecording: Bool { locked { recording } }

  var levels: (microphone: Double, reply: Double) { locked { (microphoneLevel, replyLevel) } }

  func initialize(with delegate: RTCAudioDeviceDelegate) -> Bool {
    locked { self.delegate = delegate }
    return true
  }

  func terminateDevice() -> Bool {
    shutDown()
    locked {
      delegate = nil
      playoutReady = false
      recordingReady = false
    }
    return true
  }

  func initializePlayout() -> Bool {
    locked { playoutReady = true }
    return true
  }

  func startPlayout() -> Bool {
    locked { playing = true }
    RemoteVoice.shared.startLive(self)
    runClock()
    return true
  }

  func stopPlayout() -> Bool {
    locked {
      playing = false
      playoutReady = false
    }
    return true
  }

  func initializeRecording() -> Bool {
    locked { recordingReady = true }
    return true
  }

  func startRecording() -> Bool {
    let starts = locked { () -> Bool in
      let first = !recording
      recording = true
      return first
    }
    if starts {
      let token = RemoteVoice.shared.openMicrophone { [weak self] in self?.hear($0) }
      locked { microphoneToken = token }
    }
    runClock()
    return true
  }

  func stopRecording() -> Bool {
    closeMicrophone()
    locked { recordingReady = false }
    return true
  }

  func setMicrophone(_ enabled: Bool) {
    locked {
      microphoneEnabled = enabled
      if !enabled {
        microphone = []
        microphoneFilled = false
        microphoneLevel = 0
      }
    }
  }

  func setAudible(_ next: Bool) {
    let flushes = locked { () -> Bool in
      guard audible != next else { return false }
      audible = next
      chunk = []
      quiet = Self.quietTail
      replyLevel = 0
      guard !next, generation != nil else { return false }
      generation = nil
      return true
    }
    if flushes { RemoteVoice.shared.link?.flush(generation: RemoteVoice.shared.nextGeneration()) }
  }

  func shutDown() {
    RemoteVoice.shared.stopLive(self)
    closeMicrophone()
    let flushes = locked { () -> Bool in
      playing = false
      clock += 1
      chunk = []
      defer { generation = nil }
      return generation != nil
    }
    if flushes { RemoteVoice.shared.link?.flush(generation: RemoteVoice.shared.nextGeneration()) }
  }

  private func closeMicrophone() {
    let token = locked { () -> Int? in
      recording = false
      microphone = []
      microphoneFilled = false
      microphoneLevel = 0
      defer { microphoneToken = nil }
      return microphoneToken
    }
    if let token { RemoteVoice.shared.closeMicrophone(token) }
  }

  private func hear(_ samples: [Int16]) {
    locked {
      guard recording, microphoneEnabled else { return }
      microphone.append(contentsOf: samples)
      if microphone.count > Self.microphoneBacklog {
        microphone.removeFirst(microphone.count - Self.microphoneBacklog)
      }
      if microphone.count >= Self.microphonePrebuffer { microphoneFilled = true }
      microphoneLevel = Self.level(samples)
    }
  }

  private func runClock() {
    let own = locked { () -> Int in
      clock += 1
      return clock
    }
    let thread = Thread { [weak self] in
      var next = Date()
      while let self, self.tick(own) {
        next.addTimeInterval(Self.period)
        if next.timeIntervalSinceNow < -0.5 { next = Date() }
        Thread.sleep(until: next)
      }
    }
    thread.name = "run.openbot.watch.live-audio"
    thread.qualityOfService = .userInteractive
    let previous = locked { delegate }
    previous?.dispatchAsync {
      previous?.notifyAudioInputInterrupted()
      previous?.notifyAudioOutputInterrupted()
      thread.start()
    }
  }

  private func tick(_ own: Int) -> Bool {
    let work = locked { () -> (delegate: RTCAudioDeviceDelegate, playing: Bool, recording: Bool)? in
      guard clock == own, let delegate, playing || recording else { return nil }
      return (delegate, playing, recording)
    }
    guard let work else { return false }
    if work.recording { record(work.delegate) }
    if work.playing { play(work.delegate) }
    return true
  }

  private func record(_ delegate: RTCAudioDeviceDelegate) {
    var samples = locked { () -> [Int16] in
      guard microphoneFilled else { return [] }
      let taken = Array(microphone.prefix(Self.microphoneFrames))
      microphone.removeFirst(taken.count)
      if microphone.isEmpty {
        microphoneFilled = false
        microphoneLevel = 0
      }
      return taken
    }
    if samples.count < Self.microphoneFrames {
      samples.append(contentsOf: [Int16](repeating: 0, count: Self.microphoneFrames - samples.count))
    }
    withAudio(&samples) { flags, time, buffers in
      _ = delegate.deliverRecordedData(flags, time, 0, UInt32(Self.microphoneFrames), buffers, nil, nil)
    }
  }

  private func play(_ delegate: RTCAudioDeviceDelegate) {
    var samples = [Int16](repeating: 0, count: Self.replyFrames)
    withAudio(&samples) { flags, time, buffers in
      _ = delegate.getPlayoutData(flags, time, 0, UInt32(Self.replyFrames), buffers)
    }
    let ready = locked { () -> (generation: UInt32, position: UInt32, samples: [Int16])? in
      guard audible else { return nil }
      if samples.contains(where: { $0 > Self.audiblePeak || $0 < -Self.audiblePeak }) {
        quiet = 0
      } else {
        quiet += samples.count
      }
      if quiet < Self.quietTail {
        chunk.append(contentsOf: samples)
        replyLevel = Self.level(samples)
        guard chunk.count >= Self.replyChunk else { return nil }
      } else {
        replyLevel = 0
        guard !chunk.isEmpty else { return nil }
      }
      let own = generation ?? RemoteVoice.shared.nextGeneration()
      if generation == nil { position = 0 }
      generation = own
      let sent = (generation: own, position: UInt32(position), samples: chunk)
      position += chunk.count
      chunk = []
      return sent
    }
    guard let ready else { return }
    RemoteVoice.shared.link?.reply(generation: ready.generation, position: ready.position, samples: ready.samples)
  }

  private func withAudio(
    _ samples: inout [Int16],
    _ work: (
      UnsafeMutablePointer<AudioUnitRenderActionFlags>, UnsafePointer<AudioTimeStamp>, UnsafeMutablePointer<AudioBufferList>
    ) -> Void
  ) {
    var flags = AudioUnitRenderActionFlags()
    var time = AudioTimeStamp()
    time.mHostTime = mach_absolute_time()
    time.mFlags = .hostTimeValid
    samples.withUnsafeMutableBytes { bytes in
      var buffers = AudioBufferList(
        mNumberBuffers: 1,
        mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(bytes.count), mData: bytes.baseAddress))
      work(&flags, &time, &buffers)
    }
  }

  private static func level(_ samples: [Int16]) -> Double {
    guard !samples.isEmpty else { return 0 }
    let power = samples.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(samples.count)
    return min(1, (power.squareRoot() / 32_768).squareRoot() * 1.4)
  }
}
