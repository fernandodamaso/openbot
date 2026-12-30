import SwiftUI
import simd

typealias AuroraColor = SIMD3<Double>

struct AuroraPoint {
  let position: Double
  let light: Double
  let reach: Double
  let color: AuroraColor
}

struct AuroraVoice: Equatable {
  var phase: VoicePhase
  var muted: Bool

  var still: Bool { muted || phase == .offline }
  var talks: Bool { !muted && (phase == .listening || phase == .speaking) }
  var presence: Double {
    if still { return 0.45 }
    return phase == .starting ? 0.5 : 1
  }
}

private func smooth(_ value: Double, _ low: Double, _ high: Double) -> Double {
  let part = min(1, max(0, (value - low) / (high - low)))
  return part * part * (3 - 2 * part)
}

private enum AuroraNoise {
  private static func lattice(_ x: Int32, _ y: Int32, _ z: Int32) -> Double {
    var n = (x &* 374_761_393) ^ (y &* 668_265_263) ^ (z &* 1_274_126_177)
    n = (n ^ Int32(bitPattern: UInt32(bitPattern: n) >> 13)) &* 1_103_515_245
    let bits = UInt32(bitPattern: n)
    return Double(bits ^ (bits >> 16)) / 4_294_967_296
  }

  static func value(_ x: Double, _ y: Double, _ z: Double) -> Double {
    let floors = (x.rounded(.down), y.rounded(.down), z.rounded(.down))
    let cell = (Int32(floors.0), Int32(floors.1), Int32(floors.2))
    let parts = (smooth(x - floors.0, 0, 1), smooth(y - floors.1, 0, 1), smooth(z - floors.2, 0, 1))
    var sum = 0.0
    for corner in Int32(0)..<8 {
      let step = (corner & 1, (corner >> 1) & 1, corner >> 2)
      sum +=
        lattice(cell.0 &+ step.0, cell.1 &+ step.1, cell.2 &+ step.2)
        * (step.0 == 1 ? parts.0 : 1 - parts.0)
        * (step.1 == 1 ? parts.1 : 1 - parts.1)
        * (step.2 == 1 ? parts.2 : 1 - parts.2)
    }
    return sum
  }
}

struct AuroraPalette {
  private static let gray = AuroraColor(0.47, 0.52, 0.51)
  private let colors: [AuroraColor]

  init(hex: String) {
    var hue: CGFloat = 0
    var saturation: CGFloat = 0
    var brightness: CGFloat = 0
    var alpha: CGFloat = 0
    UIColor(Color(hex: hex) ?? .blue).getHue(&hue, saturation: &saturation, brightness: &brightness, alpha: &alpha)
    let lightness = Double(brightness) * (1 - Double(saturation) / 2)
    let edge = min(lightness, 1 - lightness)
    let vivid = max(0.62, edge > 0 ? (Double(brightness) - lightness) / edge : 0)
    let base = min(0.66, max(0.42, lightness)) + 0.06
    let degrees = Double(hue) * 360
    colors = [
      Self.color(degrees - 22, vivid, base - 0.02),
      Self.color(degrees, vivid, base),
      Self.color(degrees + 18, vivid * 0.95, base + 0.04),
      Self.color(degrees + 6, vivid * 0.9, min(0.76, base + 0.11)),
    ]
  }

  func shade(_ tone: Double) -> AuroraColor {
    let at = tone - (tone / 4).rounded(.down) * 4
    let index = min(3, Int(at))
    return simd_mix(colors[index], colors[(index + 1) % 4], AuroraColor(repeating: at - Double(index)))
  }

  func dulled(_ color: AuroraColor, by amount: Double) -> AuroraColor {
    simd_mix(color, Self.gray, AuroraColor(repeating: amount))
  }

  private static func color(_ hue: Double, _ saturation: Double, _ lightness: Double) -> AuroraColor {
    let turn = (hue / 360 - (hue / 360).rounded(.down)) * 12
    let channel = { (offset: Double) -> Double in
      let k = (offset + turn).truncatingRemainder(dividingBy: 12)
      return lightness - saturation * min(lightness, 1 - lightness) * max(-1, min(k - 3, 9 - k, 1))
    }
    return AuroraColor(channel(0), channel(8), channel(4))
  }
}

@MainActor
final class AuroraModel {
  private struct Patch {
    let position: Double
    let drift: Double
    let width: Double
    let force: Double
    let tone: Double
    let rise: Double
    let life: Double
    let born: Double
  }

  static let count = 72
  private static let gain = 1.9
  private static let spread = 1.2
  private static let quiet = 0.12
  private static let patchLimit = 9
  private static let patchGap = 0.11
  private static let patchRepeat = 0.3
  private static let calmTime = 7.0
  private static let calmLevel = 0.3

  private var time = Double.random(in: 0..<600)
  private var last: Date?
  private var level = 0.0
  private var valley = 0.0
  private var patchAt = -Double.infinity
  private var patches: [Patch] = []
  private var presence = 0.0
  private var stillness = 0.0
  private var thinking = 0.0

  func points(at date: Date, level heard: Double, voice: AuroraVoice, palette: AuroraPalette, calm: Bool)
    -> [AuroraPoint]
  {
    if calm { settle(voice) } else { step(to: date, heard: heard, voice: voice) }
    let time = calm ? Self.calmTime : self.time
    let talk = calm ? (voice.talks ? Self.calmLevel : 0) : level
    let wander = time * 0.06 + AuroraNoise.value(time * 0.31, 3, 9) * 0.7
    return (0..<Self.count).map { index in
      let position = Double(index) / Double(Self.count)
      let x = cos(position * 2 * .pi)
      let y = sin(position * 2 * .pi)
      let veil = smooth(AuroraNoise.value(x * 1.15 + 9, y * 1.15 + 4, time * 0.21), 0.3, 0.75)
      let grain = 0.7 + 0.6 * AuroraNoise.value(x * 3.4 + 20, y * 3.4 + 7, time * 0.4)
      var light = veil * (0.24 + talk * 0.2) + 0.001
      var color = palette.shade(AuroraNoise.value(x * 0.9 + 2, y * 0.9 + 6, time * 0.09) * 6) * light
      func add(_ center: Double, _ width: Double, _ force: Double, _ tone: Double) {
        let turn = position - center + 0.5
        let distance = (turn - turn.rounded(.down) - 0.5) / width
        let value = force * exp(-distance * distance)
        guard value > 0.002 else { return }
        light += value
        color += palette.shade(tone) * value
      }
      if !calm {
        for patch in patches {
          let age = time - patch.born
          let left = 1 - age / patch.life
          let along = 1 - left * left
          add(
            patch.position + patch.drift * along, patch.width * (1 + along * 0.9),
            patch.force * smooth(age, 0, patch.rise) * (1 - smooth(age, patch.rise, patch.life)) * 1.9, patch.tone)
        }
      }
      if thinking > 0.01 {
        add(wander, 0.11, 0.62 * thinking * (0.6 + 0.5 * AuroraNoise.value(time * 0.7, 1, 5)), time * 0.13)
        add(
          wander * -0.7 + 0.4, 0.07, 0.5 * thinking * AuroraNoise.value(time * 0.5, 8, 2), 2 + time * 0.09)
      }
      let shown = presence * (1 - exp(-light * grain * 1.25 * Self.gain))
      return AuroraPoint(
        position: position, light: shown, reach: Self.spread * (0.15 + 1.05 * shown),
        color: palette.dulled(color / light, by: stillness))
    }
  }

  private func settle(_ voice: AuroraVoice) {
    presence = voice.presence
    stillness = voice.still ? 1 : 0
    thinking = voice.phase == .thinking ? 1 : 0
  }

  private func step(to date: Date, heard: Double, voice: AuroraVoice) {
    let seconds = min(0.1, max(0, last.map(date.timeIntervalSince) ?? 0))
    last = date
    time += seconds
    let target = voice.talks ? max(0, heard - Self.quiet) / (1 - Self.quiet) : 0
    level += (target - level) * min(1, seconds * (target > level ? 14 : 5))
    presence += (voice.presence - presence) * (1 - exp(-seconds * 4))
    stillness += ((voice.still ? 1 : 0) - stillness) * (1 - exp(-seconds * 6))
    thinking += ((voice.phase == .thinking ? 1 : 0) - thinking) * (1 - exp(-seconds * 6))
    patches.removeAll { time - $0.born >= $0.life }
    valley = min(valley, target)
    let waited = time - patchAt
    if target > 0.12, waited > Self.patchGap, target > valley + 0.12 || waited > Self.patchRepeat { light(target) }
  }

  private func light(_ target: Double) {
    valley = target
    patchAt = time
    patches.append(
      Patch(
        position: .random(in: 0..<1), drift: .random(in: -0.08...0.08),
        width: 0.045 + pow(.random(in: 0..<1), 1.5) * 0.1,
        force: min(1, target * 1.35) * .random(in: 0.6...1), tone: .random(in: 0..<4), rise: .random(in: 0.09...0.21),
        life: .random(in: 0.7...2), born: time))
    if patches.count > Self.patchLimit { patches.removeFirst() }
  }
}

struct AuroraRim {
  private static let squareWidths: Set<CGFloat> = [162, 184]
  let size: CGSize

  private var corner: CGFloat { size.width * (Self.squareWidths.contains(size.width) ? 0.18 : 0.26) }
  var scale: CGFloat { size.height / 248 }

  func depth(at position: Double) -> CGFloat {
    let y = point(position, inset: 2).y
    let toEnd = abs(y - size.height / 2) / (size.height / 2)
    return (12 + (y > size.height / 2 ? 17 : 7) * smooth(toEnd, 0.6, 1)) * scale
  }

  func turn(at position: Double) -> Double {
    guard position > 0 else { return 0 }
    let point = point(position, inset: 2)
    let turn = (atan2(point.y - size.height / 2, point.x - size.width / 2) - .pi / 2) / (2 * .pi)
    return turn - turn.rounded(.down)
  }

  func point(_ position: Double, inset: CGFloat) -> CGPoint {
    let (width, height) = (size.width, size.height)
    let radius = max(corner - inset, 3)
    let across = width - 2 * inset - 2 * radius
    let down = height - 2 * inset - 2 * radius
    let arc = .pi * radius / 2
    var left = (position - position.rounded(.down)) * (2 * across + 2 * down + 4 * arc)
    let near = inset + radius
    func curve(_ center: CGPoint, from start: CGFloat) -> CGPoint {
      let angle = start + left / radius
      return CGPoint(x: center.x + cos(angle) * radius, y: center.y + sin(angle) * radius)
    }
    if left <= across / 2 { return CGPoint(x: width / 2 - left, y: height - inset) }
    left -= across / 2
    if left <= arc { return curve(CGPoint(x: near, y: height - near), from: .pi / 2) }
    left -= arc
    if left <= down { return CGPoint(x: inset, y: height - near - left) }
    left -= down
    if left <= arc { return curve(CGPoint(x: near, y: near), from: .pi) }
    left -= arc
    if left <= across { return CGPoint(x: near + left, y: inset) }
    left -= across
    if left <= arc { return curve(CGPoint(x: width - near, y: near), from: .pi * 1.5) }
    left -= arc
    if left <= down { return CGPoint(x: width - inset, y: near + left) }
    left -= down
    if left <= arc { return curve(CGPoint(x: width - near, y: height - near), from: 0) }
    left -= arc
    return CGPoint(x: width - near - left, y: height - inset)
  }
}

private struct AuroraLayer: Identifiable {
  let id: Int
  let part: Double
  let blur: CGFloat
  let opacity: Double
  let power: Double
  let bright: Double

  static let all = [
    AuroraLayer(id: 0, part: 1, blur: 8, opacity: 0.83, power: 1, bright: 0),
    AuroraLayer(id: 1, part: 0.45, blur: 4, opacity: 0.69, power: 1.4, bright: 0.05),
    AuroraLayer(id: 2, part: 0.08, blur: 1.6, opacity: 0.69, power: 2, bright: 0.3),
  ]
}

private struct AuroraShape: Shape {
  let points: [AuroraPoint]
  let rim: AuroraRim
  let part: Double
  let shrink: CGFloat

  func path(in rect: CGRect) -> Path {
    Path { path in
      path.addRect(CGRect(origin: .zero, size: rim.size).insetBy(dx: -40, dy: -40))
      path.addLines(
        points.map { rim.point($0.position, inset: rim.depth(at: $0.position) * $0.reach * part) })
      path.closeSubpath()
    }
    .applying(CGAffineTransform(scaleX: shrink, y: shrink))
  }
}

struct VoiceAurora: View {
  private static let shrink: CGFloat = 1 / 3

  @Environment(\.accessibilityReduceMotion) private var calm
  @Environment(\.isLuminanceReduced) private var dimmed
  @State private var model = AuroraModel()
  let voice: AuroraVoice
  let palette: AuroraPalette

  var body: some View {
    GeometryReader { proxy in
      let rim = AuroraRim(size: proxy.size)
      TimelineView(.animation(minimumInterval: 1 / 30, paused: calm || dimmed)) { context in
        let points = model.points(
          at: context.date, level: VoiceCall.shared.level, voice: voice, palette: palette, calm: calm)
        ZStack {
          ForEach(AuroraLayer.all) { layer in
            AuroraShape(points: points, rim: rim, part: layer.part, shrink: Self.shrink)
              .fill(gradient(points, rim: rim, layer: layer), style: FillStyle(eoFill: true))
              .blur(radius: layer.blur * rim.scale * Self.shrink)
          }
        }
        .frame(width: proxy.size.width * Self.shrink, height: proxy.size.height * Self.shrink)
        .drawingGroup()
        .scaleEffect(1 / Self.shrink, anchor: .topLeading)
      }
    }
    .opacity(dimmed ? 0.45 : 1)
    .ignoresSafeArea()
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }

  private func gradient(_ points: [AuroraPoint], rim: AuroraRim, layer: AuroraLayer) -> AngularGradient {
    let color = { (point: AuroraPoint) -> Color in
      let shade = simd_mix(point.color, AuroraColor(repeating: 1), AuroraColor(repeating: layer.bright))
      return Color(red: shade.x, green: shade.y, blue: shade.z, opacity: layer.opacity * pow(point.light, layer.power))
    }
    var stops = points.map { Gradient.Stop(color: color($0), location: rim.turn(at: $0.position)) }
    if let first = points.first { stops.append(Gradient.Stop(color: color(first), location: 1)) }
    return AngularGradient(
      gradient: Gradient(stops: stops), center: .center, startAngle: .degrees(90), endAngle: .degrees(450))
  }
}
