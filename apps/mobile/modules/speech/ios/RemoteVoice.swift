import AVFoundation
import Foundation

public protocol RemoteVoiceLink: AnyObject {
  func listen(_ open: Bool)
  func reply(generation: UInt32, position: UInt32, samples: [Int16])
  func flush(generation: UInt32)
  func pause()
  func resume()
  func speed(percent: UInt16)
}

public final class RemoteVoice: @unchecked Sendable {
  public static let shared = RemoteVoice()
  public static let microphoneRate = 16_000.0
  public static let replyRate = 24_000.0

  private let lock = NSLock()
  private weak var currentLink: RemoteVoiceLink?
  private var routed = false
  private var generation: UInt32 = 0
  private var microphoneToken = 0
  private var microphone: (([Int16]) -> Void)?
  private var playedListener: ((_ generation: UInt32, _ samples: UInt32) -> Void)?
  private var chosenSpeed: UInt16 = 100
  private var liveOwner: ObjectIdentifier?

  private init() {}

  private func locked<Value>(_ work: () -> Value) -> Value {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  public var link: RemoteVoiceLink? {
    get { locked { currentLink } }
    set { locked { currentLink = newValue } }
  }

  public internal(set) var active: Bool {
    get { locked { routed } }
    set { locked { routed = newValue } }
  }

  public func startLive(_ owner: AnyObject) {
    locked { liveOwner = ObjectIdentifier(owner) }
    sendSpeed()
  }

  public func stopLive(_ owner: AnyObject) {
    let stops = locked { () -> Bool in
      guard liveOwner == ObjectIdentifier(owner) else { return false }
      liveOwner = nil
      return true
    }
    if stops { sendSpeed() }
  }

  func choose(speed percent: UInt16) {
    locked { chosenSpeed = percent }
    if active { sendSpeed() }
  }

  func sendSpeed() {
    link?.speed(percent: locked { liveOwner == nil ? chosenSpeed : 100 })
  }

  public func nextGeneration() -> UInt32 {
    locked {
      generation &+= 1
      return generation
    }
  }

  public func openMicrophone(_ handler: @escaping ([Int16]) -> Void) -> Int {
    let token = locked { () -> Int in
      microphoneToken += 1
      microphone = handler
      return microphoneToken
    }
    link?.listen(true)
    return token
  }

  public func closeMicrophone(_ token: Int) {
    let closed = locked { () -> Bool in
      guard token == microphoneToken, microphone != nil else { return false }
      microphone = nil
      return true
    }
    if closed { link?.listen(false) }
  }

  public func receiveMicrophone(_ samples: [Int16]) {
    locked { microphone }?(samples)
  }

  public func receivePlayed(generation: UInt32, samples: UInt32) {
    locked { playedListener }?(generation, samples)
  }

  func onPlayed(_ listener: ((_ generation: UInt32, _ samples: UInt32) -> Void)?) {
    locked { playedListener = listener }
  }
}

final class RemoteReplyPlayer {
  private struct Part {
    let id: String
    let end: Int
    let isCurrent: () -> Bool
  }

  private static let chunk = 4_800
  private static let lead = 8 * Int(RemoteVoice.replyRate)
  private static let stallLimit: TimeInterval = 5
  private static let stallCheck: TimeInterval = 1

  private let queue: DispatchQueue
  private let onStart: (String) -> Void
  private let onDone: (String) -> Void
  private let target = AVAudioFormat(
    commonFormat: .pcmFormatInt16, sampleRate: RemoteVoice.replyRate, channels: 1, interleaved: true)!
  private var converter: AVAudioConverter?
  private var generation: UInt32 = 0
  private var parts: [Part] = []
  private var waiting: [Int16] = []
  private var received = 0
  private var sent = 0
  private var played = 0
  private var paused = false
  private var movedAt = DispatchTime.now()
  private var watching = false

  init(queue: DispatchQueue, onStart: @escaping (String) -> Void, onDone: @escaping (String) -> Void) {
    self.queue = queue
    self.onStart = onStart
    self.onDone = onDone
    RemoteVoice.shared.onPlayed { [weak self] generation, samples in
      queue.async { self?.advance(generation: generation, to: Int(samples)) }
    }
  }

  private var link: RemoteVoiceLink? { RemoteVoice.shared.link }

  func open() {
    generation = RemoteVoice.shared.nextGeneration()
    RemoteVoice.shared.sendSpeed()
  }

  func setSpeed(_ speed: Float) {
    RemoteVoice.shared.choose(speed: UInt16(max(25, min(400, (speed * 100).rounded()))))
  }

  func play(_ samples: [Float], sampleRate: Double, id: String, isCurrent: @escaping () -> Bool) throws {
    let converted = try resampled(samples, sampleRate: sampleRate)
    let idle = parts.isEmpty
    waiting.append(contentsOf: converted)
    received += converted.count
    parts.append(Part(id: id, end: received, isCurrent: isCurrent))
    if idle {
      movedAt = .now()
      onStart(id)
      settle()
    }
    pump()
    watchForStall()
  }

  func pause() {
    guard !paused else { return }
    paused = true
    link?.pause()
  }

  func resume() {
    guard paused else { return }
    paused = false
    movedAt = .now()
    link?.resume()
  }

  func stop() {
    resume()
    converter = nil
    parts.removeAll()
    waiting.removeAll()
    guard received > 0 else { return }
    received = 0
    sent = 0
    played = 0
    generation = RemoteVoice.shared.nextGeneration()
    link?.flush(generation: generation)
  }

  func close() {
    let left = parts
    stop()
    for part in left where part.isCurrent() { onDone(part.id) }
  }

  private func advance(generation: UInt32, to samples: Int) {
    guard generation == self.generation, samples > played, samples <= sent else { return }
    played = samples
    movedAt = .now()
    settle()
    pump()
  }

  private func settle() {
    while let first = parts.first, first.end <= played {
      parts.removeFirst()
      if first.isCurrent() { onDone(first.id) }
      if let next = parts.first, next.isCurrent() { onStart(next.id) }
    }
  }

  private func pump() {
    var index = 0
    while index < waiting.count {
      let end = min(index + Self.chunk, waiting.count)
      guard sent + end - index - played <= Self.lead else { break }
      link?.reply(generation: generation, position: UInt32(sent), samples: Array(waiting[index..<end]))
      sent += end - index
      index = end
    }
    if index > 0 { waiting.removeFirst(index) }
  }

  private func watchForStall() {
    guard !watching, !parts.isEmpty else { return }
    watching = true
    queue.asyncAfter(deadline: .now() + Self.stallCheck) { [weak self] in
      guard let self else { return }
      self.watching = false
      let still = TimeInterval(DispatchTime.now().uptimeNanoseconds - self.movedAt.uptimeNanoseconds) / 1_000_000_000
      if !self.paused, still >= Self.stallLimit, let first = self.parts.first {
        self.played = max(self.played, min(first.end, self.sent))
        self.movedAt = .now()
        self.settle()
        self.pump()
      }
      self.watchForStall()
    }
  }

  private func resampled(_ samples: [Float], sampleRate: Double) throws -> [Int16] {
    guard sampleRate != RemoteVoice.replyRate else { return samples.map(pcm16) }
    guard !samples.isEmpty else { return [] }
    guard
      let format = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
      let input = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
      let channel = input.floatChannelData?[0]
    else { throw RemoteVoiceError.unsupportedAudio }
    if converter?.inputFormat != format { converter = AVAudioConverter(from: format, to: target) }
    let capacity = AVAudioFrameCount(Double(samples.count) * RemoteVoice.replyRate / sampleRate) + 64
    guard let converter, let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else {
      throw RemoteVoiceError.unsupportedAudio
    }
    samples.withUnsafeBufferPointer { source in
      if let base = source.baseAddress { channel.update(from: base, count: samples.count) }
    }
    input.frameLength = AVAudioFrameCount(samples.count)
    var consumed = false
    var failure: NSError?
    converter.convert(to: output, error: &failure) { _, status in
      if consumed {
        status.pointee = .noDataNow
        return nil
      }
      consumed = true
      status.pointee = .haveData
      return input
    }
    if let failure { throw failure }
    guard let converted = output.int16ChannelData?[0] else { throw RemoteVoiceError.unsupportedAudio }
    return Array(UnsafeBufferPointer(start: converted, count: Int(output.frameLength)))
  }
}

private enum RemoteVoiceError: Error {
  case unsupportedAudio
}

private func pcm16(_ sample: Float) -> Int16 {
  Int16(max(-1, min(1, sample.isFinite ? sample : 0)) * 32_767)
}
