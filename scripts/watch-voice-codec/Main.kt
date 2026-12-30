package run.openbot.mobile.wear.interop

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import kotlin.system.exitProcess
import run.openbot.mobile.wear.voice.WatchVoiceDecoder
import run.openbot.mobile.wear.voice.WatchVoiceEncoder

private fun samplesOf(bytes: ByteArray): ShortArray {
  val shorts = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
  return ShortArray(shorts.remaining()) { shorts.get(it) }
}

private fun bytesOf(samples: ShortArray): ByteArray =
  ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN).apply { samples.forEach { putShort(it) } }.array()

fun main(arguments: Array<String>) {
  val mode = arguments.firstOrNull()
  val encoder = WatchVoiceEncoder()
  val lines = generateSequence(::readLine).filter { it.isNotEmpty() }
  for (line in lines) {
    val input = Base64.getDecoder().decode(line)
    val output =
      when (mode) {
        "encode" -> encoder.encode(samplesOf(input))
        "decode" -> WatchVoiceDecoder.decode(input)?.let(::bytesOf)
        else -> {
          System.err.println("unknown mode")
          exitProcess(2)
        }
      }
    println(output?.let { Base64.getEncoder().encodeToString(it) } ?: "invalid")
  }
}
