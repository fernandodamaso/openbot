import Foundation

enum VoiceCodec {
  static let headerBytes = 6
  static let blockLimit = Int(UInt16.max)

  private static let steps: [Int32] = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107,
    118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
    1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
    6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794,
    32767,
  ]
  private static let indexChanges = [-1, -1, -1, -1, 2, 4, 6, 8]

  private struct State {
    var predictor: Int32
    var index: Int

    mutating func apply(_ code: UInt8) {
      let step = VoiceCodec.steps[index]
      var change = step >> 3
      if code & 4 != 0 { change += step }
      if code & 2 != 0 { change += step >> 1 }
      if code & 1 != 0 { change += step >> 2 }
      predictor = min(32_767, max(-32_768, code & 8 != 0 ? predictor - change : predictor + change))
      index = min(VoiceCodec.steps.count - 1, max(0, index + VoiceCodec.indexChanges[Int(code & 7)]))
    }

    mutating func encode(_ sample: Int16) -> UInt8 {
      let step = VoiceCodec.steps[index]
      var difference = Int32(sample) - predictor
      var code: UInt8 = 0
      if difference < 0 {
        code = 8
        difference = -difference
      }
      if difference >= step {
        code |= 4
        difference -= step
      }
      if difference >= step >> 1 {
        code |= 2
        difference -= step >> 1
      }
      if difference >= step >> 2 { code |= 1 }
      apply(code)
      return code
    }
  }

  struct Encoder {
    private var index = 0

    mutating func encode(_ samples: [Int16]) -> Data {
      guard let first = samples.first, samples.count <= VoiceCodec.blockLimit else { return Data() }
      var block = Data(capacity: VoiceCodec.headerBytes + samples.count / 2)
      block.appendLittleEndian(UInt16(bitPattern: first))
      block.append(UInt8(index))
      block.append(0)
      block.appendLittleEndian(UInt16(samples.count))
      var state = State(predictor: Int32(first), index: index)
      var low: UInt8?
      for sample in samples.dropFirst() {
        let code = state.encode(sample)
        if let waiting = low {
          block.append(waiting | code << 4)
          low = nil
        } else {
          low = code
        }
      }
      if let low { block.append(low) }
      index = state.index
      return block
    }
  }

  static func decode(_ block: Data) -> [Int16]? {
    guard block.count >= headerBytes, let first = block.littleEndian(at: 0, as: UInt16.self),
      let count = block.littleEndian(at: 4, as: UInt16.self)
    else { return nil }
    let bytes = [UInt8](block)
    let index = Int(bytes[2])
    guard count > 0, index < steps.count, bytes.count == headerBytes + Int(count) / 2 else { return nil }
    let start = Int16(bitPattern: first)
    var state = State(predictor: Int32(start), index: index)
    var samples = [start]
    samples.reserveCapacity(Int(count))
    for position in 0..<Int(count) - 1 {
      let pair = bytes[headerBytes + position / 2]
      state.apply(position % 2 == 0 ? pair & 15 : pair >> 4)
      samples.append(Int16(state.predictor))
    }
    return samples
  }
}

extension Data {
  mutating func appendLittleEndian<Value: FixedWidthInteger>(_ value: Value) {
    Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
  }

  func littleEndian<Value: FixedWidthInteger>(at offset: Int, as type: Value.Type) -> Value? {
    guard offset >= 0, count >= offset + MemoryLayout<Value>.size else { return nil }
    return withUnsafeBytes { Value(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: type)) }
  }
}

enum VoiceFrame {
  static let control: UInt8 = 0
  static let microphone: UInt8 = 1
  static let reply: UInt8 = 2
  static let flush: UInt8 = 3
  static let pause: UInt8 = 4
  static let resume: UInt8 = 5
  static let played: UInt8 = 6
  static let listen: UInt8 = 7
  static let speed: UInt8 = 8

  static func make(_ tag: UInt8, _ body: Data = Data()) -> Data {
    var frame = Data([tag])
    frame.append(body)
    return frame
  }
}

final class VoiceOutbox: @unchecked Sendable {
  private static let messagesOnTheWay = 2
  private static let messageBytes = 48_000
  private static let answerLimit: TimeInterval = 3
  private static let gatherTime: TimeInterval = 0.03

  private let lock = NSLock()
  private let transmit: (_ message: Data, _ answered: @escaping (Bool) -> Void) -> Void
  private let onLost: () -> Void
  private var frames: [Data] = []
  private var onTheWay: Set<Int> = []
  private var sent = 0
  private var gathering = false

  init(
    transmit: @escaping (_ message: Data, _ answered: @escaping (Bool) -> Void) -> Void,
    onLost: @escaping () -> Void = {}
  ) {
    self.transmit = transmit
    self.onLost = onLost
  }

  func send(_ frame: Data) {
    lock.lock()
    let urgent = frame.first == VoiceFrame.control
    if urgent {
      frames.insert(frame, at: frames.firstIndex { $0.first != VoiceFrame.control } ?? frames.endIndex)
    } else {
      frames.append(frame)
    }
    let gathers = !urgent && !gathering
    if gathers { gathering = true }
    lock.unlock()
    if urgent { next(urgent: true) } else if gathers { gather() }
  }

  private func gather() {
    DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + Self.gatherTime) { [weak self] in
      guard let self else { return }
      lock.lock()
      gathering = false
      lock.unlock()
      next()
    }
  }

  func drop(tag: UInt8) {
    lock.lock()
    frames.removeAll { $0.first == tag }
    lock.unlock()
  }

  static func frames(in message: Data) -> [Data] {
    var found: [Data] = []
    var rest = message
    while let length = rest.littleEndian(at: 0, as: UInt32.self), length > 0, rest.count >= 4 + Int(length) {
      found.append(Data(rest.dropFirst(4).prefix(Int(length))))
      rest = rest.dropFirst(4 + Int(length))
    }
    return found
  }

  private func next(urgent: Bool = false) {
    lock.lock()
    guard !frames.isEmpty, onTheWay.count < Self.messagesOnTheWay + (urgent ? 1 : 0) else {
      lock.unlock()
      return
    }
    var message = Data()
    var count = 0
    for frame in frames {
      guard message.isEmpty || message.count + 4 + frame.count <= Self.messageBytes else { break }
      message.appendLittleEndian(UInt32(frame.count))
      message.append(frame)
      count += 1
    }
    frames.removeFirst(count)
    sent += 1
    let own = sent
    onTheWay.insert(own)
    lock.unlock()
    transmit(message) { [weak self] arrived in
      if !arrived { self?.onLost() }
      self?.finish(own)
    }
    DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + Self.answerLimit) { [weak self] in
      self?.finish(own)
    }
  }

  private func finish(_ message: Int) {
    lock.lock()
    let waited = onTheWay.remove(message) != nil
    lock.unlock()
    if waited { next() }
  }
}
