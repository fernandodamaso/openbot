import AVFoundation
import Foundation

enum VoiceAudioError: Error {
  case noMicrophone
}

final class VoiceAudio: @unchecked Sendable {
  private struct Block {
    let token: Int
    let end: UInt32
    let samples: [Float]
  }

  private static let microphoneRate = 16_000.0
  private static let replyRate = 24_000.0
  private static let microphoneFrame = 1_600
  private static let meterFrame: AVAudioFrameCount = 2_400
  private static let prebuffer = 12_000
  private static let prebufferLimit = 0.4
  private static let echoTail = 0.25
  private static let heartbeat = 1.0

  private let queue = DispatchQueue(label: "run.openbot.watch.voice-audio", qos: .userInteractive)
  private let replyFormat = AVAudioFormat(standardFormatWithSampleRate: replyRate, channels: 1)!
  private let microphoneFormat = AVAudioFormat(
    commonFormat: .pcmFormatInt16, sampleRate: microphoneRate, channels: 1, interleaved: true)!
  private let send: (Data) -> Void
  private let onLevel: (Double) -> Void
  private let onFailure: () -> Void

  private var engine = AVAudioEngine()
  private var node = AVAudioPlayerNode()
  private var observers: [NSObjectProtocol] = []
  private var timer: DispatchSourceTimer?
  private var running = false
  private var listening = false
  private var muted = false
  private var paused = false
  private var playing = false
  private var encoder = VoiceCodec.Encoder()
  private var tempo = VoiceTempo()
  private var heard: [Int16] = []
  private var scheduled: [Block] = []
  private var nextToken = 0
  private var generation: UInt32 = 0
  private var silenced: UInt32?
  private var received: UInt32 = 0
  private var played: UInt32 = 0
  private var quietAt = DispatchTime.now()

  init(send: @escaping (Data) -> Void, onLevel: @escaping (Double) -> Void, onFailure: @escaping () -> Void) {
    self.send = send
    self.onLevel = onLevel
    self.onFailure = onFailure
  }

  func start() async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      queue.async { [self] in
        do {
          running = true
          try open()
          observe()
          beat()
          continuation.resume()
        } catch {
          shutDown()
          continuation.resume(throwing: error)
        }
      }
    }
  }

  func stop() {
    queue.async { [self] in shutDown() }
  }

  func setMuted(_ next: Bool) {
    queue.async { [self] in
      muted = next
      heard = []
    }
  }

  func silenceReply() {
    queue.async { [self] in
      guard running, !scheduled.isEmpty else { return }
      silenced = generation
      drop(for: generation)
    }
  }

  func receive(tag: UInt8, body: Data) {
    queue.async { [self] in
      guard running else { return }
      switch tag {
      case VoiceFrame.reply:
        receiveReply(body)
      case VoiceFrame.flush:
        if let next = body.littleEndian(at: 0, as: UInt32.self), next >= generation { drop(for: next) }
      case VoiceFrame.pause:
        paused = true
        playing = false
        node.pause()
        onLevel(0)
      case VoiceFrame.resume:
        paused = false
        play()
      case VoiceFrame.listen:
        listening = body.first == 1
        heard = []
        encoder = VoiceCodec.Encoder()
      case VoiceFrame.speed:
        if let percent = body.littleEndian(at: 0, as: UInt16.self) {
          tempo.speed = min(4, max(0.25, Double(percent) / 100))
        }
      default:
        break
      }
    }
  }

  private func receiveReply(_ body: Data) {
    guard let own = body.littleEndian(at: 0, as: UInt32.self), own >= generation, own != silenced,
      let position = body.littleEndian(at: 4, as: UInt32.self),
      let samples = VoiceCodec.decode(body.dropFirst(8))
    else { return }
    if own > generation { drop(for: own) }
    received = position &+ UInt32(samples.count)
    schedule(tempo.process(samples.map { Float($0) / 32_768 }), end: received &- UInt32(tempo.heldSamples))
    if scheduled.isEmpty { finishTempo() }
  }

  private func finishTempo() {
    guard tempo.holdsAudio else { return }
    schedule(tempo.flush(), end: received)
  }

  private func drop(for next: UInt32) {
    generation = next
    scheduled = []
    received = 0
    played = 0
    paused = false
    playing = false
    tempo.reset()
    node.stop()
    onLevel(0)
  }

  private func schedule(_ samples: [Float], end: UInt32) {
    guard !samples.isEmpty else { return }
    nextToken += 1
    let block = Block(token: nextToken, end: end, samples: samples)
    scheduled.append(block)
    enqueue(block)
    if scheduled.reduce(0, { $0 + $1.samples.count }) >= Self.prebuffer {
      play()
    } else {
      queue.asyncAfter(deadline: .now() + Self.prebufferLimit) { [weak self] in self?.play() }
    }
  }

  private func enqueue(_ block: Block) {
    guard let buffer = AVAudioPCMBuffer(pcmFormat: replyFormat, frameCapacity: AVAudioFrameCount(block.samples.count)),
      let channel = buffer.floatChannelData?[0]
    else { return }
    block.samples.withUnsafeBufferPointer { source in
      if let base = source.baseAddress { channel.update(from: base, count: block.samples.count) }
    }
    buffer.frameLength = AVAudioFrameCount(block.samples.count)
    node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      self?.queue.async { self?.finished(block.token) }
    }
  }

  private func play() {
    guard running, !paused, !playing, !scheduled.isEmpty, engine.isRunning else { return }
    playing = true
    node.play()
  }

  private func finished(_ token: Int) {
    guard running, scheduled.first?.token == token else { return }
    played = scheduled.removeFirst().end
    if scheduled.isEmpty { finishTempo() }
    if scheduled.isEmpty {
      playing = false
      node.pause()
      quietAt = .now() + Self.echoTail
      onLevel(0)
    }
    sendPlayed()
  }

  private var speaking: Bool {
    !paused && (!scheduled.isEmpty || DispatchTime.now() < quietAt)
  }

  private func hear(_ samples: [Int16]) {
    guard running else { return }
    heard.append(contentsOf: samples)
    while heard.count >= Self.microphoneFrame {
      let frame = Array(heard.prefix(Self.microphoneFrame))
      heard.removeFirst(Self.microphoneFrame)
      let open = listening && !muted && !speaking
      if !speaking { onLevel(open ? Self.level(frame) : 0) }
      if open { send(VoiceFrame.make(VoiceFrame.microphone, encoder.encode(frame))) }
    }
  }

  private func sendPlayed() {
    var body = Data()
    body.appendLittleEndian(generation)
    body.appendLittleEndian(played)
    send(VoiceFrame.make(VoiceFrame.played, body))
  }

  private func beat() {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + Self.heartbeat, repeating: Self.heartbeat)
    timer.setEventHandler { [weak self] in self?.sendPlayed() }
    timer.resume()
    self.timer = timer
  }

  private func open() throws {
    let session = AVAudioSession.sharedInstance()
    var options: AVAudioSession.CategoryOptions = []
    if #available(watchOS 11, *) { options.insert(.allowBluetoothHFP) }
    try session.setCategory(.playAndRecord, mode: .default, options: options)
    try session.setActive(true)
    engine = AVAudioEngine()
    node = AVAudioPlayerNode()
    engine.attach(node)
    engine.connect(node, to: engine.mainMixerNode, format: replyFormat)
    node.installTap(onBus: 0, bufferSize: Self.meterFrame, format: replyFormat) { [weak self] buffer, _ in
      guard let self, let channel = buffer.floatChannelData?[0] else { return }
      let level = Self.level(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
      self.queue.async { if self.playing { self.onLevel(level) } }
    }
    let input = engine.inputNode
    let hardware = input.outputFormat(forBus: 0)
    guard hardware.sampleRate > 0, hardware.channelCount > 0 else { throw VoiceAudioError.noMicrophone }
    var converter: AVAudioConverter?
    let target = microphoneFormat
    input.installTap(onBus: 0, bufferSize: 4_096, format: nil) { [weak self] buffer, _ in
      guard let self else { return }
      if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: target) }
      guard let converter, let samples = Self.convert(buffer, with: converter) else { return }
      self.queue.async { self.hear(samples) }
    }
    engine.prepare()
    try engine.start()
  }

  private func reopen() {
    guard running else { return }
    scheduled = scheduled.map { block in
      nextToken += 1
      return Block(token: nextToken, end: block.end, samples: block.samples)
    }
    engine.inputNode.removeTap(onBus: 0)
    node.removeTap(onBus: 0)
    engine.stop()
    playing = false
    do {
      try open()
      scheduled.forEach(enqueue)
      play()
    } catch {
      onFailure()
    }
  }

  private func observe() {
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) {
        [weak self] notification in
        let type = (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt)
          .flatMap(AVAudioSession.InterruptionType.init)
        if type == .ended { self?.queue.async { self?.reopen() } }
      },
      center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: nil) {
        [weak self] notification in
        let changed = (notification.object as AnyObject?).map(ObjectIdentifier.init)
        self?.queue.async {
          guard let self, changed == ObjectIdentifier(self.engine), !self.engine.isRunning else { return }
          self.reopen()
        }
      },
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: nil) {
        [weak self] _ in self?.queue.async { self?.reopen() }
      },
    ]
  }

  private func shutDown() {
    guard running else { return }
    running = false
    timer?.cancel()
    timer = nil
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    scheduled = []
    tempo.reset()
    engine.inputNode.removeTap(onBus: 0)
    node.removeTap(onBus: 0)
    node.stop()
    engine.stop()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter) -> [Int16]? {
    let ratio = converter.outputFormat.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 16
    guard let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: capacity) else { return nil }
    var consumed = false
    var failure: NSError?
    converter.convert(to: output, error: &failure) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return buffer
    }
    guard failure == nil, let channel = output.int16ChannelData?[0] else { return nil }
    return Array(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
  }

  private static func level(_ samples: [Int16]) -> Double {
    let power = samples.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(max(1, samples.count))
    return level(loudness: power.squareRoot() / 32_768)
  }

  private static func level(_ samples: UnsafeBufferPointer<Float>) -> Double {
    let power = samples.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(max(1, samples.count))
    return level(loudness: power.squareRoot())
  }

  private static func level(loudness: Double) -> Double {
    min(1, loudness.squareRoot() * 2)
  }
}
