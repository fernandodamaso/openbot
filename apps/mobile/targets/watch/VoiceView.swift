import SwiftUI

struct VoiceView: View {
  @Environment(\.watchText) private var text
  @Environment(\.dismiss) private var dismiss
  @ObservedObject private var call = VoiceCall.shared
  let recipient: WatchRecipient

  var body: some View {
    Group {
      switch call.status {
      case .denied:
        notice(text(TextKey.voiceMicrophone), symbol: "mic.slash.fill")
      case .phoneMissing(let needsUnlock):
        notice(
          needsUnlock ? text(TextKey.offlineUnlock) : phoneDetail,
          title: text.optional(TextKey.voicePhoneTitle) ?? text(TextKey.offlineTitle), symbol: "iphone.slash")
      case .failed(let message):
        notice(message, symbol: "exclamationmark.circle.fill")
      case .idle, .running, .ended:
        conversation
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .colorBackground(recipient.color, opacity: 0.16)
    .navigationTitle(recipient.name)
    .task { await call.start(target, text: text) }
    .onDisappear { call.end() }
    .onChange(of: call.status) { _, status in
      if status == .ended { dismiss() }
    }
  }

  private var target: VoiceTarget {
    switch recipient {
    case .agent(let agent): return VoiceTarget(kind: .agent, key: agent.key)
    case .channel(let channel): return VoiceTarget(kind: .channel, key: channel.key)
    }
  }

  private var words: Bool { !call.spoken.isEmpty || !call.caption.isEmpty }

  private var conversation: some View {
    content
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .padding(.bottom, VoiceFace.size * 0.42)
      .contentShape(Rectangle())
      .onTapGesture(perform: act)
      .overlay(alignment: .bottom) {
        Button(action: act) {
          VoiceFace(recipient: recipient, thinking: call.phase == .thinking, still: voice.still)
        }
        .buttonStyle(.plain)
        .disabled(!call.canInterrupt && !call.canSendNow)
        .accessibilityLabel(text(call.phase == .listening ? TextKey.voiceSendNow : TextKey.voiceInterrupt))
        .accessibilityValue(call.label)
        .primaryActionShortcut()
        .offset(y: VoiceFace.size * 0.62)
      }
      .background { VoiceAurora(voice: voice, palette: AuroraPalette(hex: recipient.color)) }
      .toolbar {
        ToolbarItemGroup(placement: .bottomBar) {
          Button {
            call.toggleMute()
          } label: {
            Image(systemName: call.muted ? "mic.slash.fill" : "mic.fill")
          }
          .foregroundStyle(call.muted ? .orange : .primary)
          .disabled(!call.canMute)
          .accessibilityLabel(text(call.muted ? TextKey.voiceUnmute : TextKey.voiceMute))
          Spacer()
          Button {
            call.end()
            dismiss()
          } label: {
            Image(systemName: "xmark")
          }
          .foregroundStyle(.red)
          .accessibilityLabel(text(TextKey.voiceEnd))
        }
      }
  }

  @ViewBuilder
  private var content: some View {
    if let error = call.error {
      ScrollView {
        VStack(spacing: 3) {
          Text(call.label).font(.headline)
          Text(error).font(.caption2).foregroundStyle(.orange)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
      }
    } else if words {
      VoiceWords(
        spoken: call.spoken, caption: call.caption, speaking: call.phase == .speaking,
        thinking: call.phase == .thinking ? call.label : nil, tint: Color.stateTint(hex: recipient.color))
    } else {
      Text(call.label)
        .font(.headline)
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .contentTransition(.opacity)
        .animation(.snappy, value: call.label)
    }
  }

  private var voice: AuroraVoice { AuroraVoice(phase: call.phase, muted: call.muted && call.phase == .listening) }

  private func act() {
    if call.canInterrupt { call.interrupt() } else { call.sendNow() }
  }

  private var phoneDetail: String { text.optional(TextKey.voicePhoneDetail) ?? text(TextKey.offlineDetail) }

  private func notice(_ message: String, title: String? = nil, symbol: String) -> some View {
    ScrollView {
      VStack(spacing: 8) {
        Image(systemName: symbol)
          .font(.system(size: 30))
          .foregroundStyle(.orange)
          .accessibilityHidden(true)
        if let title {
          Text(title)
            .font(.headline)
            .multilineTextAlignment(.center)
        }
        Text(message)
          .font(.footnote)
          .multilineTextAlignment(.center)
        Button(text(TextKey.retry)) {
          Task { await call.start(target, text: text) }
        }
      }
      .padding(.horizontal, 6)
      .frame(maxWidth: .infinity)
    }
  }
}

private struct VoiceWords: View {
  let spoken: String
  let caption: String
  let speaking: Bool
  let thinking: String?
  let tint: Color

  var body: some View {
    GeometryReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 3) {
          words
            .font(.body.weight(.medium))
            .privacySensitive()
          if let thinking {
            Text(thinking)
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
        .frame(maxWidth: .infinity, minHeight: proxy.size.height, alignment: .bottomLeading)
      }
      .defaultScrollAnchor(.bottom)
      .mask {
        LinearGradient(
          stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.2)], startPoint: .top,
          endPoint: .bottom)
      }
    }
    .padding(.horizontal, 15)
  }

  private var words: Text {
    guard speaking else { return Text(caption).foregroundStyle(.white.opacity(thinking == nil ? 1 : 0.6)) }
    let current = Text(caption).foregroundStyle(tint)
    return spoken.isEmpty ? current : Text(spoken + " ").foregroundStyle(.white.opacity(0.6)) + current
  }
}

private struct VoiceFace: View {
  static let size: CGFloat = 48
  private static let artScale: CGFloat = 1.65

  @EnvironmentObject private var session: WatchSession
  let recipient: WatchRecipient
  let thinking: Bool
  let still: Bool

  var body: some View {
    Group {
      if case .agent(let agent) = recipient, let working = art(agent.faces?.working), let idle = art(agent.avatar) {
        idle
          .opacity(thinking ? 0 : 1)
          .overlay { working.opacity(thinking ? 1 : 0) }
          .frame(width: Self.size, height: Self.size)
      } else {
        RecipientAvatar(recipient: recipient, size: Self.size)
      }
    }
    .contentShape(Circle())
    .saturation(still ? 0.25 : 1)
    .opacity(still ? 0.65 : 1)
    .animation(.easeInOut(duration: 0.35), value: thinking)
    .animation(.easeInOut(duration: 0.35), value: still)
  }

  private func art(_ name: String?) -> some View? {
    name.flatMap(session.picture(named:)).map { image in
      Image(uiImage: image)
        .resizable()
        .scaledToFit()
        .frame(width: Self.size * Self.artScale, height: Self.size * Self.artScale)
    }
  }
}

struct TalkButton: View {
  @EnvironmentObject private var session: WatchSession
  @Environment(\.watchText) private var text
  let route: WatchRoute
  let color: String
  @Binding var path: [WatchRoute]

  var body: some View {
    if session.voiceSupported {
      Button {
        path.append(route)
      } label: {
        ActionLabel(title: text(TextKey.talk), symbol: "waveform")
      }
      .tint(Color(hex: color) ?? .blue)
    }
  }
}
