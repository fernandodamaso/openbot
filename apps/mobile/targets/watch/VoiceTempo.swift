import Accelerate

struct VoiceTempo {
  private static let overlap = 240
  private static let search = 360
  private static let searchStep = 2
  private static let window = search + 2 * overlap

  var speed = 1.0 {
    didSet { if speed != oldValue { changed = true } }
  }
  private var changed = false
  private var input: [Float] = []
  private var tail: [Float] = []

  var heldSamples: Int { input.count }
  var holdsAudio: Bool { !input.isEmpty || !tail.isEmpty }

  mutating func reset() {
    input = []
    tail = []
  }

  mutating func process(_ samples: [Float]) -> [Float] {
    if speed == 1, !holdsAudio { return samples }
    if changed, speed == 1 {
      changed = false
      return flush() + samples
    }
    changed = false
    input.append(contentsOf: samples)
    var output: [Float] = []
    output.reserveCapacity(Int(Double(samples.count) / speed) + Self.window)
    var position = 0.0
    while Int(position) + Self.window <= input.count {
      let nominal = Int(position)
      let start = tail.isEmpty ? nominal : nominal + bestOffset(from: nominal)
      if tail.isEmpty {
        output.append(contentsOf: input[start..<start + Self.overlap])
      } else {
        for index in 0..<Self.overlap {
          let blend = Float(index) / Float(Self.overlap)
          output.append(tail[index] * (1 - blend) + input[start + index] * blend)
        }
      }
      tail = Array(input[start + Self.overlap..<start + 2 * Self.overlap])
      position += Double(Self.overlap) * speed
    }
    input.removeFirst(min(Int(position), input.count))
    return output
  }

  mutating func flush() -> [Float] {
    defer { reset() }
    guard !tail.isEmpty else { return input }
    guard input.count >= Self.overlap else { return tail }
    let blended = (0..<Self.overlap).map { index -> Float in
      let blend = Float(index) / Float(Self.overlap)
      return tail[index] * (1 - blend) + input[index] * blend
    }
    return blended + input[Self.overlap...]
  }

  private func bestOffset(from nominal: Int) -> Int {
    var best = 0
    var bestScore = -Float.infinity
    input.withUnsafeBufferPointer { source in
      tail.withUnsafeBufferPointer { reference in
        guard let source = source.baseAddress, let reference = reference.baseAddress else { return }
        let count = vDSP_Length(Self.overlap)
        for offset in stride(from: 0, to: Self.search, by: Self.searchStep) {
          let candidate = source + nominal + offset
          var match: Float = 0
          var energy: Float = 0
          vDSP_dotpr(reference, 1, candidate, 1, &match, count)
          vDSP_svesq(candidate, 1, &energy, count)
          let score = match / (energy + 1e-6).squareRoot()
          if score > bestScore {
            bestScore = score
            best = offset
          }
        }
      }
    }
    return best
  }
}
