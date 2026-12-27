import Foundation

private let wordStartTolerance: TimeInterval = 0.05

struct SpeechWord {
  let location: Int
  let start: TimeInterval
  let end: TimeInterval
}

struct SpeechPhrases {
  private var open = ""
  private var closedLetters = ""
  private var closedUntil: TimeInterval = 0

  mutating func hear(_ text: String) {
    open = text
  }

  mutating func close(_ text: String, words: [SpeechWord]) -> String {
    let phrase = text.isEmpty ? open : unclosedText(text, words: words)
    open = ""
    closedLetters += letters(phrase)
    closedUntil = max(closedUntil, words.last?.end ?? 0)
    return phrase
  }

  private func unclosedText(_ text: String, words: [SpeechWord]) -> String {
    let heard = letters(text)
    guard !closedLetters.isEmpty, open.isEmpty || heard.hasPrefix(closedLetters) else { return text }
    let repeats = closedLetters.hasSuffix(heard)
    guard closedUntil > 0 else { return repeats && open.isEmpty ? "" : text }
    if let word = words.first(where: { $0.start >= closedUntil - wordStartTolerance }) {
      return (text as NSString).substring(from: word.location)
    }
    return repeats || open.isEmpty ? "" : text
  }

  private func letters(_ text: String) -> String {
    text.lowercased().filter { $0.isLetter || $0.isNumber }
  }
}
