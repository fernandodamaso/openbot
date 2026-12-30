package run.openbot.mobile.wear.ui

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.SweepGradient
import android.provider.Settings
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntSize
import androidx.core.graphics.createBitmap
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random
import run.openbot.mobile.wear.voice.VoiceCalls
import run.openbot.mobile.wear.voice.VoicePhase

private const val POINTS = 72
private const val GAIN = 1.9f
private const val SPREAD = 1.2f
private const val QUIET = 0.12f
private const val PATCH_LIMIT = 9
private const val PATCH_GAP = 0.11f
private const val PATCH_REPEAT = 0.3f
private const val CALM_TIME = 7f
private const val CALM_LEVEL = 0.3f
private const val FRAME_NANOS = 1_000_000_000L / 30
private const val DESIGN_HEIGHT = 248f
private const val SQUARE_CORNER = 0.18f

data class AuroraVoice(val phase: VoicePhase, val muted: Boolean) {
  val still: Boolean
    get() = muted || phase == VoicePhase.Offline

  val talks: Boolean
    get() = !muted && (phase == VoicePhase.Listening || phase == VoicePhase.Speaking)

  val presence: Float
    get() =
      when {
        still -> 0.45f
        phase == VoicePhase.Starting -> 0.5f
        else -> 1f
      }
}

private class AuroraPoint(val position: Float, val light: Float, val reach: Float, val color: FloatArray)

private fun mix(from: Float, to: Float, part: Float): Float = from + (to - from) * part

private fun smooth(value: Float, low: Float, high: Float): Float {
  val part = ((value - low) / (high - low)).coerceIn(0f, 1f)
  return part * part * (3 - 2 * part)
}

private object AuroraNoise {
  private fun lattice(x: Int, y: Int, z: Int): Float {
    var n = (x * 374_761_393) xor (y * 668_265_263) xor (z * 1_274_126_177)
    n = (n xor (n ushr 13)) * 1_103_515_245
    return ((n xor (n ushr 16)).toLong() and 0xFFFF_FFFFL) / 4_294_967_296f
  }

  fun value(x: Float, y: Float, z: Float): Float {
    val (cellX, cellY, cellZ) = Triple(floor(x), floor(y), floor(z))
    val partX = smooth(x - cellX, 0f, 1f)
    val partY = smooth(y - cellY, 0f, 1f)
    val partZ = smooth(z - cellZ, 0f, 1f)
    var sum = 0f
    for (corner in 0 until 8) {
      val stepX = corner and 1
      val stepY = (corner shr 1) and 1
      val stepZ = corner shr 2
      sum +=
        lattice(cellX.toInt() + stepX, cellY.toInt() + stepY, cellZ.toInt() + stepZ) *
          (if (stepX == 1) partX else 1 - partX) *
          (if (stepY == 1) partY else 1 - partY) *
          (if (stepZ == 1) partZ else 1 - partZ)
    }
    return sum
  }
}

private class AuroraPalette(color: Color) {
  private val colors: List<FloatArray>

  init {
    val highest = maxOf(color.red, color.green, color.blue)
    val lowest = minOf(color.red, color.green, color.blue)
    val delta = highest - lowest
    val lightness = (highest + lowest) / 2
    val hue =
      when {
        delta == 0f -> 0f
        highest == color.red -> (color.green - color.blue) / delta
        highest == color.green -> (color.blue - color.red) / delta + 2
        else -> (color.red - color.green) / delta + 4
      } * 60
    val saturation = if (delta == 0f) 0f else delta / (1 - abs(2 * lightness - 1))
    val vivid = saturation.coerceIn(0.62f, 1f)
    val base = lightness.coerceIn(0.42f, 0.66f) + 0.06f
    colors =
      listOf(
        channels(hue - 22, vivid, base - 0.02f),
        channels(hue, vivid, base),
        channels(hue + 18, vivid * 0.95f, base + 0.04f),
        channels(hue + 6, vivid * 0.9f, min(0.76f, base + 0.11f)),
      )
  }

  fun shade(tone: Float): FloatArray {
    val at = tone.mod(4f)
    val index = min(3, at.toInt())
    val (from, to) = colors[index] to colors[(index + 1) % 4]
    return FloatArray(3) { mix(from[it], to[it], at - index) }
  }

  private fun channels(hue: Float, saturation: Float, lightness: Float): FloatArray {
    val color = Color.hsl(hue.mod(360f), saturation, lightness)
    return floatArrayOf(color.red, color.green, color.blue)
  }
}

private class AuroraModel {
  private class Patch(
    val position: Float,
    val drift: Float,
    val width: Float,
    val force: Float,
    val tone: Float,
    val rise: Float,
    val life: Float,
    val born: Float,
  )

  private val gray = floatArrayOf(0.47f, 0.52f, 0.51f)
  private val patches = ArrayDeque<Patch>()
  private var time = Random.nextFloat() * 600
  private var last = 0L
  private var level = 0f
  private var valley = 0f
  private var patchAt = Float.NEGATIVE_INFINITY
  private var presence = 0f
  private var stillness = 0f
  private var thinking = 0f

  fun points(nanos: Long, heard: Float, voice: AuroraVoice, palette: AuroraPalette, calm: Boolean): List<AuroraPoint> {
    if (calm) settle(voice) else step(nanos, heard, voice)
    val time = if (calm) CALM_TIME else this.time
    val talk = if (calm) (if (voice.talks) CALM_LEVEL else 0f) else level
    val wander = time * 0.06f + AuroraNoise.value(time * 0.31f, 3f, 9f) * 0.7f
    return List(POINTS) { index ->
      val position = index.toFloat() / POINTS
      val x = cos(position * 2 * PI.toFloat())
      val y = sin(position * 2 * PI.toFloat())
      val veil = smooth(AuroraNoise.value(x * 1.15f + 9, y * 1.15f + 4, time * 0.21f), 0.3f, 0.75f)
      val grain = 0.7f + 0.6f * AuroraNoise.value(x * 3.4f + 20, y * 3.4f + 7, time * 0.4f)
      var light = veil * (0.24f + talk * 0.2f) + 0.001f
      val color = palette.shade(AuroraNoise.value(x * 0.9f + 2, y * 0.9f + 6, time * 0.09f) * 6)
      for (channel in color.indices) color[channel] *= light
      fun add(center: Float, width: Float, force: Float, tone: Float) {
        val turn = position - center + 0.5f
        val distance = (turn - floor(turn) - 0.5f) / width
        val value = force * exp(-distance * distance)
        if (value <= 0.002f) return
        light += value
        val shade = palette.shade(tone)
        for (channel in color.indices) color[channel] += shade[channel] * value
      }
      if (!calm) {
        for (patch in patches) {
          val age = time - patch.born
          val left = 1 - age / patch.life
          val along = 1 - left * left
          add(
            patch.position + patch.drift * along,
            patch.width * (1 + along * 0.9f),
            patch.force * smooth(age, 0f, patch.rise) * (1 - smooth(age, patch.rise, patch.life)) * 1.9f,
            patch.tone,
          )
        }
      }
      if (thinking > 0.01f) {
        add(wander, 0.11f, 0.62f * thinking * (0.6f + 0.5f * AuroraNoise.value(time * 0.7f, 1f, 5f)), time * 0.13f)
        add(wander * -0.7f + 0.4f, 0.07f, 0.5f * thinking * AuroraNoise.value(time * 0.5f, 8f, 2f), 2 + time * 0.09f)
      }
      for (channel in color.indices) color[channel] = mix(color[channel] / light, gray[channel], stillness)
      val shown = presence * (1 - exp(-light * grain * 1.25f * GAIN))
      AuroraPoint(position, shown, SPREAD * (0.15f + 1.05f * shown), color)
    }
  }

  private fun settle(voice: AuroraVoice) {
    presence = voice.presence
    stillness = if (voice.still) 1f else 0f
    thinking = if (voice.phase == VoicePhase.Thinking) 1f else 0f
  }

  private fun step(nanos: Long, heard: Float, voice: AuroraVoice) {
    val seconds = if (last == 0L) 0f else ((nanos - last) / 1e9f).coerceIn(0f, 0.1f)
    last = nanos
    time += seconds
    val target = if (voice.talks) max(0f, heard - QUIET) / (1 - QUIET) else 0f
    level += (target - level) * min(1f, seconds * (if (target > level) 14 else 5))
    presence += (voice.presence - presence) * (1 - exp(-seconds * 4))
    stillness += ((if (voice.still) 1f else 0f) - stillness) * (1 - exp(-seconds * 6))
    thinking += ((if (voice.phase == VoicePhase.Thinking) 1f else 0f) - thinking) * (1 - exp(-seconds * 6))
    patches.removeAll { time - it.born >= it.life }
    valley = min(valley, target)
    val waited = time - patchAt
    if (target > 0.12f && waited > PATCH_GAP && (target > valley + 0.12f || waited > PATCH_REPEAT)) light(target)
  }

  private fun light(target: Float) {
    valley = target
    patchAt = time
    patches.addLast(
      Patch(
        position = Random.nextFloat(),
        drift = (Random.nextFloat() - 0.5f) * 0.16f,
        width = 0.045f + Random.nextFloat().pow(1.5f) * 0.1f,
        force = min(1f, target * 1.35f) * (0.6f + Random.nextFloat() * 0.4f),
        tone = Random.nextFloat() * 4,
        rise = 0.09f + Random.nextFloat() * 0.12f,
        life = 0.7f + Random.nextFloat() * 1.3f,
        born = time,
      ),
    )
    if (patches.size > PATCH_LIMIT) patches.removeFirst()
  }
}

private class AuroraRim(private val width: Float, private val height: Float, round: Boolean) {
  private val corner = if (round) min(width, height) / 2 else width * SQUARE_CORNER
  val scale: Float = height / DESIGN_HEIGHT

  fun depth(position: Float): Float {
    val y = point(position, 2f)[1]
    val toEnd = abs(y - height / 2) / (height / 2)
    return (12 + (if (y > height / 2) 17 else 7) * smooth(toEnd, 0.6f, 1f)) * scale
  }

  fun turn(position: Float): Float {
    if (position == 0f) return 0f
    val (x, y) = point(position, 2f)
    val turn = (atan2(y - height / 2, x - width / 2) - PI.toFloat() / 2) / (2 * PI.toFloat())
    return turn - floor(turn)
  }

  fun point(position: Float, inset: Float): FloatArray {
    val radius = max(corner - inset, 3f)
    val across = width - 2 * inset - 2 * radius
    val down = height - 2 * inset - 2 * radius
    val quarter = PI.toFloat() / 2
    val arc = quarter * radius
    val near = inset + radius
    var left = (position - floor(position)) * (2 * across + 2 * down + 4 * arc)
    fun curve(x: Float, y: Float, start: Float): FloatArray {
      val angle = start + left / radius
      return floatArrayOf(x + cos(angle) * radius, y + sin(angle) * radius)
    }
    if (left < across / 2) return floatArrayOf(width / 2 - left, height - inset)
    left -= across / 2
    if (left <= arc) return curve(near, height - near, quarter)
    left -= arc
    if (left < down) return floatArrayOf(inset, height - near - left)
    left -= down
    if (left <= arc) return curve(near, near, quarter * 2)
    left -= arc
    if (left < across) return floatArrayOf(near + left, inset)
    left -= across
    if (left <= arc) return curve(width - near, near, quarter * 3)
    left -= arc
    if (left < down) return floatArrayOf(width - inset, near + left)
    left -= down
    if (left <= arc) return curve(width - near, height - near, 0f)
    left -= arc
    return floatArrayOf(width - near - left, height - inset)
  }
}

private class AuroraSheet {
  private var bitmap: Bitmap? = null

  fun draw(width: Float, height: Float, content: (Canvas) -> Unit): ImageBitmap {
    val across = ceil(width / SHRINK).toInt().coerceAtLeast(1)
    val down = ceil(height / SHRINK).toInt().coerceAtLeast(1)
    val target = bitmap?.takeIf { it.width == across && it.height == down } ?: createBitmap(across, down)
    bitmap = target
    target.eraseColor(android.graphics.Color.TRANSPARENT)
    val canvas = Canvas(target)
    canvas.scale(across / width, down / height)
    content(canvas)
    return target.asImageBitmap()
  }

  private companion object {
    const val SHRINK = 3f
  }
}

private class AuroraLayer(
  val part: Float,
  val blur: Float,
  val opacity: Float,
  val power: Float,
  val bright: Float,
) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val path = Path()
  private val turned = Matrix()

  fun draw(canvas: Canvas, points: List<AuroraPoint>, rim: AuroraRim, width: Float, height: Float) {
    val edge = 40 * rim.scale
    path.rewind()
    path.fillType = Path.FillType.EVEN_ODD
    path.addRect(-edge, -edge, width + edge, height + edge, Path.Direction.CW)
    points.forEachIndexed { index, point ->
      val (x, y) = rim.point(point.position, rim.depth(point.position) * point.reach * part)
      if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    path.close()
    val colors = IntArray(points.size + 1) { color(points[it % points.size]) }
    val stops = FloatArray(points.size + 1) { if (it < points.size) rim.turn(points[it].position) else 1f }
    turned.setRotate(90f, width / 2, height / 2)
    paint.shader = SweepGradient(width / 2, height / 2, colors, stops).apply { setLocalMatrix(turned) }
    paint.maskFilter = BlurMaskFilter(blur * rim.scale * BLUR_RADIUS, BlurMaskFilter.Blur.NORMAL)
    canvas.drawPath(path, paint)
  }

  private fun color(point: AuroraPoint): Int =
    Color(
        red = mix(point.color[0], 1f, bright).coerceIn(0f, 1f),
        green = mix(point.color[1], 1f, bright).coerceIn(0f, 1f),
        blue = mix(point.color[2], 1f, bright).coerceIn(0f, 1f),
        alpha = (opacity * point.light.pow(power)).coerceIn(0f, 1f),
      )
      .toArgb()

  private companion object {
    const val BLUR_RADIUS = 1.73f
  }
}

@Composable
fun VoiceAurora(voice: AuroraVoice, color: Color) {
  val round = LocalConfiguration.current.isScreenRound
  val resolver = LocalContext.current.contentResolver
  val calm = remember { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
  val model = remember { AuroraModel() }
  val palette = remember(color) { AuroraPalette(color) }
  val sheet = remember { AuroraSheet() }
  val layers = remember {
    listOf(
      AuroraLayer(part = 1f, blur = 8f, opacity = 0.83f, power = 1f, bright = 0f),
      AuroraLayer(part = 0.45f, blur = 4f, opacity = 0.69f, power = 1.4f, bright = 0.05f),
      AuroraLayer(part = 0.08f, blur = 1.6f, opacity = 0.69f, power = 2f, bright = 0.3f),
    )
  }
  val shown by rememberUpdatedState(voice)
  var frame by remember { mutableLongStateOf(0L) }
  if (!calm) {
    LaunchedEffect(Unit) {
      while (true) withFrameNanos { now -> if (now - frame >= FRAME_NANOS - FRAME_NANOS / 8) frame = now }
    }
  }
  androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
    val points = model.points(frame, VoiceCalls.level.value, shown, palette, calm)
    val rim = AuroraRim(size.width, size.height, round)
    val picture = sheet.draw(size.width, size.height) { canvas ->
      layers.forEach { it.draw(canvas, points, rim, size.width, size.height) }
    }
    drawImage(
      picture,
      dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()),
      filterQuality = FilterQuality.Low,
    )
  }
}
