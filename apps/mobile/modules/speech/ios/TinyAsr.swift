import Foundation
import TinyAsrC
import zlib

private let maximumLoadedPacks = 3
private let errorBytes = 512
private let languageBytes = 32
private let unpackChunkBytes = 1 << 20

struct TinyAsrFiles {
  let directory: URL
  let codes: [String]
  let packs: [String]
  let paragraphs: String
  let languageDetector: String
  let speechDetector: String
}

private struct TinyAsrWord: Decodable {
  let text: String
  let join: Bool?
}

private func fastCores() -> Int? {
  var count: Int32 = 0
  var size = MemoryLayout<Int32>.size
  guard sysctlbyname("hw.perflevel0.physicalcpu", &count, &size, nil, 0) == 0, count > 0 else { return nil }
  return Int(count)
}

final class TinyAsrRecognizer: PhoneRecognizer {
  var language = ""
  private let files: TinyAsrFiles
  private let packOf: [String: String]
  private let speechDetector: URL
  private let threads: UInt32
  private var loaded: [(name: String, pack: OpaquePointer)] = []
  private var languageDetector: OpaquePointer?

  init(files: TinyAsrFiles, threads: Int) throws {
    guard let first = files.codes.first, files.codes.count == files.packs.count else {
      throw SpeechError.modelLoadFailed
    }
    self.files = files
    packOf = Dictionary(zip(files.codes, files.packs), uniquingKeysWith: { known, _ in known })
    speechDetector = files.directory.appendingPathComponent(files.speechDetector)
    self.threads = UInt32(max(1, min(threads, fastCores() ?? threads)))
    _ = try pack(for: first)
    if files.codes.count > 1 { languageDetector = try loadLanguageDetector() }
  }

  deinit {
    loaded.forEach { tinyasr_free($0.pack) }
    tinylid_free(languageDetector)
  }

  private func loadLanguageDetector() throws -> OpaquePointer {
    let model = try Data(contentsOf: files.directory.appendingPathComponent(files.languageDetector))
    let speech = try Data(contentsOf: speechDetector)
    let detector = model.withUnsafeBytes { tinylid_load($0.bindMemory(to: UInt8.self).baseAddress, $0.count) }
    guard let detector else { throw SpeechError.modelLoadFailed }
    _ = speech.withUnsafeBytes { tinylid_set_vad(detector, $0.bindMemory(to: UInt8.self).baseAddress, $0.count) }
    tinylid_set_threads(detector, threads)
    return detector
  }

  private func pack(for code: String) throws -> OpaquePointer {
    guard let name = packOf[code] else { throw SpeechError.modelLoadFailed }
    if let index = loaded.firstIndex(where: { $0.name == name }) {
      let known = loaded.remove(at: index)
      loaded.append(known)
      return known.pack
    }
    if loaded.count >= maximumLoadedPacks { tinyasr_free(loaded.removeFirst().pack) }
    var error = [CChar](repeating: 0, count: errorBytes)
    let path = files.directory.appendingPathComponent(name).path
    guard let pack = tinyasr_load_file(path, speechDetector.path, &error, error.count) else {
      throw SpeechError.modelLoadFailed
    }
    _ = tinyasr_set_para_file(pack, files.directory.appendingPathComponent(files.paragraphs).path, &error, error.count)
    tinyasr_set_threads(pack, threads)
    loaded.append((name, pack))
    return pack
  }

  private func spokenCode(_ samples: [Float]) -> String? {
    guard let languageDetector else { return files.codes.first }
    var detected = [CChar](repeating: 0, count: languageBytes)
    let found = tinylid_detect(
      languageDetector, samples, samples.count, files.codes.joined(separator: ","), &detected, detected.count, nil
    )
    if found == 0 { return nil }
    let code = String(cString: detected).lowercased()
    return files.codes.first { $0.lowercased() == code } ?? files.codes.first
  }

  func decode(_ samples: [Float]) -> String {
    guard !samples.isEmpty, let code = spokenCode(samples), let pack = try? pack(for: code) else { return "" }
    var error = [CChar](repeating: 0, count: errorBytes)
    guard let file = tinyasr_file_new(pack, code, 0, &error, error.count) else { return "" }
    defer { tinyasr_file_free(file) }
    tinyasr_file_push(file, samples, samples.count)
    tinyasr_file_finish(file)
    var text = ""
    let decoder = JSONDecoder()
    while let next = tinyasr_file_next(file) {
      let words = (try? decoder.decode([TinyAsrWord].self, from: Data(bytes: next, count: strlen(next)))) ?? []
      for word in words where !word.text.isEmpty {
        if let last = text.last, last != "\n", last != " ", word.join != true { text += " " }
        text += word.text
      }
    }
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

func unpackGzip(_ source: URL, to destination: URL) throws {
  guard let input = gzopen(source.path, "rb") else { throw SpeechError.unpackFailed }
  var open = true
  defer { if open { gzclose(input) } }
  guard FileManager.default.createFile(atPath: destination.path, contents: nil) else { throw SpeechError.unpackFailed }
  let output = try FileHandle(forWritingTo: destination)
  defer { try? output.close() }
  var chunk = [UInt8](repeating: 0, count: unpackChunkBytes)
  while true {
    let count = gzread(input, &chunk, UInt32(chunk.count))
    guard count >= 0 else { throw SpeechError.unpackFailed }
    if count == 0 { break }
    try output.write(contentsOf: chunk[0..<Int(count)])
  }
  open = false
  guard gzclose(input) == Z_OK else { throw SpeechError.unpackFailed }
}
