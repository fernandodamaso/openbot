import Foundation
import OpenBotSpeech
import UIKit
import WatchConnectivity
import os

let watchVoiceLog = Logger(subsystem: "run.openbot.mobile", category: "WatchVoice")

final class WatchVoiceLink: RemoteVoiceLink, @unchecked Sendable {
  static let shared = WatchVoiceLink()

  private static let silenceLimit: TimeInterval = 10
  private static let silenceCheck: TimeInterval = 1

  private let queue = DispatchQueue(label: "run.openbot.watch.voice", qos: .userInitiated)
  private var encoder = VoiceCodec.Encoder()
  private var outbox = WatchVoiceLink.makeOutbox()
  private var open = false
  private var heardAt = DispatchTime.now()
  private var messages: [String] = []
  private var deliver: ((String) -> Void)?
  private var closed: (() -> Void)?
  private var task: UIBackgroundTaskIdentifier = .invalid

  private init() {}

  func activate() {
    RemoteVoice.shared.link = self
  }

  func onMessage(_ listener: ((String) -> Void)?) {
    queue.async { [self] in
      deliver = listener
      guard let listener else { return }
      let waiting = messages
      messages = []
      waiting.forEach(listener)
    }
  }

  func onClosed(_ listener: (() -> Void)?) {
    queue.async { [self] in closed = listener }
  }

  func receive(_ message: Data) {
    VoiceOutbox.frames(in: message).forEach(receive(frame:))
  }

  private func receive(frame: Data) {
    queue.async { [self] in
      guard let tag = frame.first else { return }
      let body = frame.dropFirst()
      if tag == VoiceFrame.control {
        receiveControl(body)
        return
      }
      guard open else { return }
      heardAt = .now()
      switch tag {
      case VoiceFrame.microphone:
        if let samples = VoiceCodec.decode(body) { RemoteVoice.shared.receiveMicrophone(samples) }
      case VoiceFrame.played:
        guard let generation = body.littleEndian(at: 0, as: UInt32.self),
          let samples = body.littleEndian(at: 4, as: UInt32.self)
        else { return }
        RemoteVoice.shared.receivePlayed(generation: generation, samples: samples)
      default:
        break
      }
    }
  }

  func send(message: String) {
    send(VoiceFrame.control, Data(message.utf8))
  }

  func close() {
    queue.async { [self] in end() }
  }

  func listen(_ open: Bool) {
    send(VoiceFrame.listen, Data([open ? 1 : 0]))
  }

  func reply(generation: UInt32, position: UInt32, samples: [Int16]) {
    queue.async { [self] in
      guard open else { return }
      var body = Data()
      body.appendLittleEndian(generation)
      body.appendLittleEndian(position)
      body.append(encoder.encode(samples))
      transmit(VoiceFrame.make(VoiceFrame.reply, body))
    }
  }

  func flush(generation: UInt32) {
    var body = Data()
    body.appendLittleEndian(generation)
    queue.async { [self] in outbox.drop(tag: VoiceFrame.reply) }
    send(VoiceFrame.flush, body)
  }

  func pause() {
    send(VoiceFrame.pause)
  }

  func resume() {
    send(VoiceFrame.resume)
  }

  func speed(percent: UInt16) {
    var body = Data()
    body.appendLittleEndian(percent)
    send(VoiceFrame.speed, body)
  }

  private func receiveControl(_ body: Data) {
    guard let message = String(data: body, encoding: .utf8), message.utf8.count <= 4_000 else { return }
    let starts = Self.type(of: message) == "start"
    guard open || starts else { return }
    heardAt = .now()
    if starts { begin() }
    if let deliver {
      deliver(message)
      return
    }
    messages.append(message)
    if starts { DispatchQueue.main.async { Self.startReact() } }
  }

  @MainActor
  private static func startReact() {
    guard let starter = NSClassFromString("OpenBotHeadlessReact") as AnyObject? else { return }
    let selector = NSSelectorFromString("start")
    if starter.responds(to: selector) { _ = starter.perform(selector) }
  }

  private static func type(of message: String) -> String? {
    let object = try? JSONSerialization.jsonObject(with: Data(message.utf8)) as? [String: Any]
    return object?["type"] as? String
  }

  private func begin() {
    encoder = VoiceCodec.Encoder()
    outbox = Self.makeOutbox()
    holdApp(true)
    watchVoiceLog.notice("Watch voice link opens")
    guard !open else { return }
    open = true
    checkSilence()
  }

  private func checkSilence() {
    queue.asyncAfter(deadline: .now() + Self.silenceCheck) { [weak self] in
      guard let self, self.open else { return }
      let silent = TimeInterval(DispatchTime.now().uptimeNanoseconds - self.heardAt.uptimeNanoseconds) / 1_000_000_000
      if silent >= Self.silenceLimit {
        watchVoiceLog.notice("Watch voice link is silent")
        self.end()
        self.closed?()
        return
      }
      self.checkSilence()
    }
  }

  private func end() {
    guard open else { return }
    open = false
    messages = []
    holdApp(false)
    watchVoiceLog.notice("Watch voice link closes")
  }

  private func send(_ tag: UInt8, _ body: Data = Data()) {
    queue.async { [self] in
      guard open else { return }
      transmit(VoiceFrame.make(tag, body))
    }
  }

  private func transmit(_ frame: Data) {
    outbox.send(frame)
  }

  private static func makeOutbox() -> VoiceOutbox {
    VoiceOutbox { message, answered in
      let session = WCSession.default
      guard session.activationState == .activated else {
        answered(false)
        return
      }
      session.sendMessageData(message) { _ in
        answered(true)
      } errorHandler: { error in
        let failure = error as NSError
        watchVoiceLog.error("Frames not sent: \(failure.domain, privacy: .public) \(failure.code, privacy: .public)")
        answered(false)
      }
    }
  }

  private func holdApp(_ hold: Bool) {
    DispatchQueue.main.async { [self] in
      let previous = task
      task = .invalid
      if hold {
        task = UIApplication.shared.beginBackgroundTask(withName: "OpenBot watch voice") { [weak self] in
          self?.holdApp(false)
        }
      }
      if previous != .invalid { UIApplication.shared.endBackgroundTask(previous) }
    }
  }
}
