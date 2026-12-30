package run.openbot.mobile.wear.voice

import java.nio.ByteBuffer
import java.nio.ByteOrder

object WatchVoiceFrame {
  const val CONTROL = 0
  const val MICROPHONE = 1
  const val REPLY = 2
  const val FLUSH = 3
  const val PAUSE = 4
  const val RESUME = 5
  const val PLAYED = 6
  const val LISTEN = 7
  const val SPEED = 8
  const val LENGTH_LIMIT = 65_536
}

private const val HEADER_BYTES = 6
private const val LAST_STEP = 88

private val STEPS =
  intArrayOf(
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
    130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
    1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
    7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
  )

private val STEP_CHANGES = intArrayOf(-1, -1, -1, -1, 2, 4, 6, 8)

private class AdpcmState(var predictor: Int, var index: Int) {
  fun decode(code: Int): Int {
    val step = STEPS[index]
    var difference = step shr 3
    if (code and 4 != 0) difference += step
    if (code and 2 != 0) difference += step shr 1
    if (code and 1 != 0) difference += step shr 2
    predictor = (if (code and 8 != 0) predictor - difference else predictor + difference).coerceIn(-32_768, 32_767)
    index = (index + STEP_CHANGES[code and 7]).coerceIn(0, LAST_STEP)
    return predictor
  }

  fun encode(sample: Int): Int {
    val step = STEPS[index]
    var difference = sample - predictor
    var code = 0
    if (difference < 0) {
      code = 8
      difference = -difference
    }
    if (difference >= step) {
      code = code or 4
      difference -= step
    }
    if (difference >= step shr 1) {
      code = code or 2
      difference -= step shr 1
    }
    if (difference >= step shr 2) code = code or 1
    decode(code)
    return code
  }
}

class WatchVoiceEncoder {
  private var index = 0

  fun encode(samples: ShortArray): ByteArray {
    val state = AdpcmState(samples.firstOrNull()?.toInt() ?: 0, index)
    val bytes = ByteBuffer.allocate(HEADER_BYTES + samples.size / 2).order(ByteOrder.LITTLE_ENDIAN)
    bytes.putShort(state.predictor.toShort())
    bytes.put(index.toByte())
    bytes.put(0)
    bytes.putShort(samples.size.toShort())
    var low = 0
    for (at in 1 until samples.size) {
      val code = state.encode(samples[at].toInt())
      if (at % 2 == 1) low = code else bytes.put((low or (code shl 4)).toByte())
    }
    if (samples.isNotEmpty() && samples.size % 2 == 0) bytes.put(low.toByte())
    index = state.index
    return bytes.array()
  }
}

object WatchVoiceDecoder {
  fun decode(block: ByteArray, offset: Int = 0): ShortArray? {
    if (block.size - offset < HEADER_BYTES) return null
    val bytes = ByteBuffer.wrap(block, offset, block.size - offset).order(ByteOrder.LITTLE_ENDIAN)
    val first = bytes.short
    val index = bytes.get().toInt() and 0xff
    bytes.get()
    val count = bytes.short.toInt() and 0xffff
    if (index > LAST_STEP || bytes.remaining() < count / 2) return null
    if (count == 0) return ShortArray(0)
    val state = AdpcmState(first.toInt(), index)
    val samples = ShortArray(count)
    samples[0] = first
    val codes = bytes.position()
    for (at in 1 until count) {
      val pair = bytes.get(codes + (at - 1) / 2).toInt() and 0xff
      samples[at] = state.decode(if (at % 2 == 1) pair and 0x0f else pair shr 4).toShort()
    }
    return samples
  }
}
