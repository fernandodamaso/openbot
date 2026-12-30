import AVFoundation
import SwiftUI
import WatchConnectivity
import WatchKit

enum VoicePhase: String, Decodable {
  case starting, listening, thinking, speaking, offline
}

enum VoiceStatus: Equatable {
  case idle
  case running
  case denied
  case phoneMissing(needsUnlock: Bool)
  case failed(String)
  case ended
}

struct VoiceTarget: Equatable {
  enum Kind: String, Encodable {
    case agent, channel
  }

  let kind: Kind
  let key: AgentKey
}

enum VoiceEngine: String, Decodable {
  case phone, gpt, gemini
}

private struct VoiceUpdate: Decodable {
  let type: String
  let call: String
  let phase: VoicePhase?
  let muted: Bool?
  let engine: VoiceEngine?
  let label: String?
  let caption: String?
  let error: String?
}

private struct VoiceRequest: Encodable {
  let type: String
  let call: String
  var kind: VoiceTarget.Kind?
  var serverId: String?
  var id: String?
  var muted: Bool?
}

@MainActor
final class VoiceCall: ObservableObject {
  static let shared = VoiceCall()

  private static let answerLimit: TimeInterval = 20
  private static let phoneAnswerLimit: TimeInterval = 15
  private static let phoneLostLimit: TimeInterval = 3
  private static let lostLimit: TimeInterval = 10
  private static let lostGap: TimeInterval = 3
  private static let spokenLimit = 400
  private static let muteAnswerLimit: TimeInterval = 4

  @Published private(set) var status = VoiceStatus.idle
  @Published private(set) var phase = VoicePhase.starting
  @Published private(set) var label = ""
  @Published private(set) var error: String?
  @Published private(set) var muted = false
  @Published private(set) var engine = VoiceEngine.phone
  @Published private(set) var caption = ""
  @Published private(set) var spoken = ""
  private(set) var level = 0.0

  private var call: String?
  private var audio: VoiceAudio?
  private var text = WatchText()
  private var heard = ""
  private var muteAskedAt = Date.distantPast
  private var answered = false
  private var lostSince: Date?
  private var lostAt = Date.distantPast

  private init() {}

  func start(_ target: VoiceTarget, text: WatchText) async {
    guard call == nil else { return }
    let own = UUID().uuidString
    call = own
    self.text = text
    status = .running
    phase = .starting
    label = text(TextKey.voiceStarting)
    error = nil
    muted = false
    level = 0
    engine = .phone
    caption = ""
    spoken = ""
    heard = ""
    answered = false
    lostSince = nil
    let phoneNear = await Self.phoneReachable()
    guard call == own else { return }
    guard phoneNear else {
      phoneMissing()
      return
    }
    let asks = AVAudioApplication.shared.recordPermission == .undetermined
    let allowed = await AVAudioApplication.requestRecordPermission()
    guard call == own else { return }
    guard allowed else {
      close(.denied)
      return
    }
    if asks {
      let stillNear = await Self.phoneReachable()
      guard call == own else { return }
      guard stillNear else {
        phoneMissing()
        return
      }
    }
    let audio = VoiceAudio(
      send: { VoiceLink.send($0) },
      onLevel: { level in Task { @MainActor in VoiceCall.shared.hear(level, call: own) } },
      onFailure: { Task { @MainActor in VoiceCall.shared.audioFailed(call: own) } })
    self.audio = audio
    VoiceLink.audio = audio
    do {
      try await audio.start()
    } catch {
      if call == own { fail(text(TextKey.error(.failed))) } else { audio.stop() }
      return
    }
    guard call == own else {
      audio.stop()
      return
    }
    send(
      VoiceRequest(
        type: "start", call: own, kind: target.kind, serverId: target.key.serverId, id: target.key.id))
    Task {
      try? await Task.sleep(nanoseconds: UInt64(Self.answerLimit * 1_000_000_000))
      if call == own, !answered { hangUp(.failed(text(TextKey.error(.asleep)))) }
    }
  }

  func end() {
    guard call != nil else {
      status = .idle
      return
    }
    hangUp(.idle)
  }

  func toggleMute() {
    guard let call, canMute else { return }
    muted.toggle()
    muteAskedAt = Date()
    if phase == .listening { label = text(muted ? TextKey.voiceMuted : TextKey.voiceListening) }
    audio?.setMuted(muted)
    WKInterfaceDevice.current().play(.click)
    send(VoiceRequest(type: "mute", call: call, muted: muted))
  }

  func interrupt() {
    guard let call, canInterrupt else { return }
    audio?.silenceReply()
    WKInterfaceDevice.current().play(.click)
    send(VoiceRequest(type: "interrupt", call: call))
  }

  func sendNow() {
    guard let call, canSendNow else { return }
    WKInterfaceDevice.current().play(.click)
    send(VoiceRequest(type: "sendNow", call: call))
  }

  var canMute: Bool { status == .running && phase != .starting }
  var canInterrupt: Bool { status == .running && (phase == .thinking || phase == .speaking) }
  var canSendNow: Bool { status == .running && phase == .listening && !muted && engine == .phone }

  func receive(_ json: Data) {
    guard let update = try? JSONDecoder().decode(VoiceUpdate.self, from: json), update.call == call else { return }
    answered = true
    if update.type == "ended" {
      if let error = update.error { fail(error) } else { close(.ended) }
      return
    }
    guard update.type == "state" else { return }
    let next = update.phase ?? phase
    if next == .listening, phase != .listening, update.muted != true { WKInterfaceDevice.current().play(.start) }
    engine = update.engine ?? engine
    show(update.caption ?? "", in: next)
    phase = next
    error = update.error
    let mute = update.muted ?? muted
    let waits = mute != muted && Date().timeIntervalSince(muteAskedAt) <= Self.muteAnswerLimit
    if !waits || phase != .listening { label = update.label ?? label }
    if mute == muted {
      muteAskedAt = .distantPast
    } else if !waits {
      muted = mute
      audio?.setMuted(mute)
    }
  }

  private func show(_ next: String, in nextPhase: VoicePhase) {
    guard nextPhase == .speaking else {
      heard = next
      spoken = ""
      caption = next
      return
    }
    let words = next == heard ? "" : next
    if phase != .speaking {
      spoken = ""
    } else if engine == .phone, words != caption, !caption.isEmpty, !words.hasPrefix(caption) {
      spoken = String((spoken.isEmpty ? caption : "\(spoken) \(caption)").suffix(Self.spokenLimit))
    }
    caption = words
  }

  func phoneAnswered() {
    lostSince = nil
  }

  func frameLost() {
    guard call != nil else { return }
    let now = Date()
    if now.timeIntervalSince(lostAt) > Self.lostGap { lostSince = nil }
    lostAt = now
    let since = lostSince ?? now
    lostSince = since
    if now.timeIntervalSince(since) >= Self.lostLimit { phoneMissing() }
  }

  private static func phoneReachable() async -> Bool {
    let deadline = Date().addingTimeInterval(phoneAnswerLimit)
    var seen = Date()
    var check: PhoneCheck?
    while Date() < deadline, Date().timeIntervalSince(seen) < phoneLostLimit {
      if VoiceLink.phoneNear {
        seen = Date()
        if check == nil || check?.state == .failed { check = VoiceLink.askPhone() }
      }
      if check?.state == .answered { return true }
      guard (try? await Task.sleep(for: .milliseconds(100))) != nil else { return false }
    }
    return false
  }

  private func phoneMissing() {
    close(.phoneMissing(needsUnlock: WCSession.default.iOSDeviceNeedsUnlockAfterRebootForReachability))
  }

  private func hear(_ next: Double, call own: String) {
    if call == own, level != next { level = next }
  }

  private func audioFailed(call own: String) {
    if call == own { hangUp(.failed(text(TextKey.error(.failed)))) }
  }

  private func hangUp(_ next: VoiceStatus) {
    if let call { send(VoiceRequest(type: "end", call: call)) }
    close(next)
  }

  private func fail(_ message: String) {
    close(.failed(message))
  }

  private func close(_ next: VoiceStatus) {
    call = nil
    if audio != nil { WKInterfaceDevice.current().play(.stop) }
    audio?.stop()
    audio = nil
    VoiceLink.audio = nil
    level = 0
    status = next
  }

  private func send(_ request: VoiceRequest) {
    guard let json = try? JSONEncoder().encode(request) else { return }
    VoiceLink.send(VoiceFrame.make(VoiceFrame.control, json))
  }
}

@MainActor
final class PhoneCheck {
  enum State {
    case waiting, answered, failed
  }

  var state = State.waiting
}

enum VoiceLink {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var current: VoiceAudio?
  private static let outbox = VoiceOutbox(
    transmit: { message, answered in
      let session = WCSession.default
      guard session.activationState == .activated else {
        answered(false)
        return
      }
      session.sendMessageData(message) { _ in
        answered(true)
      } errorHandler: { _ in
        answered(false)
      }
    },
    onLost: { Task { @MainActor in VoiceCall.shared.frameLost() } })

  static var audio: VoiceAudio? {
    get {
      lock.lock()
      defer { lock.unlock() }
      return current
    }
    set {
      lock.lock()
      defer { lock.unlock() }
      current = newValue
    }
  }

  static func send(_ frame: Data) {
    outbox.send(frame)
  }

  static var phoneNear: Bool {
    WCSession.default.activationState == .activated && WCSession.default.isReachable
  }

  @MainActor
  static func askPhone() -> PhoneCheck {
    let check = PhoneCheck()
    WCSession.default.sendMessageData(Data()) { _ in
      Task { @MainActor in check.state = .answered }
    } errorHandler: { _ in
      Task { @MainActor in check.state = .failed }
    }
    return check
  }

  static func receive(_ message: Data) {
    VoiceOutbox.frames(in: message).forEach(receive(frame:))
  }

  private static func receive(frame: Data) {
    guard let tag = frame.first else { return }
    let body = Data(frame.dropFirst())
    Task { @MainActor in VoiceCall.shared.phoneAnswered() }
    if tag == VoiceFrame.control {
      Task { @MainActor in VoiceCall.shared.receive(body) }
    } else {
      audio?.receive(tag: tag, body: body)
    }
  }
}
