import Foundation

let mode = CommandLine.arguments.dropFirst().first ?? ""
let blockSamples = CommandLine.arguments.dropFirst(2).first.flatMap(Int.init) ?? 1_600
let input = FileHandle.standardInput.readDataToEndOfFile()
var output = Data()

switch mode {
case "encode":
  var encoder = VoiceCodec.Encoder()
  let samples = stride(from: 0, to: input.count - 1, by: 2).compactMap { input.littleEndian(at: $0, as: Int16.self) }
  for start in stride(from: 0, to: samples.count, by: blockSamples) {
    let block = encoder.encode(Array(samples[start..<min(start + blockSamples, samples.count)]))
    output.appendLittleEndian(UInt32(block.count))
    output.append(block)
  }
case "decode":
  var offset = 0
  while let length = input.littleEndian(at: offset, as: UInt32.self) {
    let start = offset + 4
    let end = start + Int(length)
    guard end <= input.count, let samples = VoiceCodec.decode(input.subdata(in: start..<end)) else {
      FileHandle.standardError.write(Data("Invalid block at byte \(offset)\n".utf8))
      exit(1)
    }
    for sample in samples { output.appendLittleEndian(sample) }
    offset = end
  }
case "burst":
  let answerTime = 1.0
  let frames = input.littleEndian(at: 0, as: UInt32.self).map(Int.init) ?? 0
  let began = DispatchTime.now()
  let lock = NSLock()
  var arrivals: [(frames: Int, milliseconds: UInt64)] = []
  let outbox = VoiceOutbox { message, answered in
    let count = VoiceOutbox.frames(in: message).count
    lock.lock()
    arrivals.append((count, (DispatchTime.now().uptimeNanoseconds - began.uptimeNanoseconds) / 1_000_000))
    lock.unlock()
    DispatchQueue.global().asyncAfter(deadline: .now() + answerTime) { answered(true) }
  }
  for _ in 0..<frames {
    outbox.send(VoiceFrame.make(VoiceFrame.reply, Data(count: blockSamples / 2 + 14)))
  }
  Thread.sleep(forTimeInterval: answerTime / 2)
  lock.lock()
  output.append(Data(arrivals.map { "\($0.frames) \($0.milliseconds)" }.joined(separator: "\n").utf8))
  lock.unlock()
default:
  FileHandle.standardError.write(Data("Usage: watch-voice-codec encode|decode|burst [block samples] < input > output\n".utf8))
  exit(2)
}

FileHandle.standardOutput.write(output)
