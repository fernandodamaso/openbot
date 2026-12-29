package run.openbot.mobile.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.MaterialTheme
import kotlinx.coroutines.CoroutineScope
import run.openbot.mobile.wear.core.ServerPalette
import run.openbot.mobile.wear.core.WatchColors
import run.openbot.mobile.wear.core.WatchText
import run.openbot.mobile.wear.data.WatchState
import run.openbot.mobile.wear.data.WatchStore

object WatchTones {
  private const val SOFT_MAX_SATURATION = 0.45f
  val Blue = Color(WatchColors.BLUE)
  val Orange = Color(WatchColors.ORANGE)
  val Green = Color(0xFF30D158)
  val Red = Color(0xFFFF453A)
  val Secondary = Color(0xFFAEAEB2)
  val Muted = Color(0xFF8E8E93)
  val Card = Color.White.copy(alpha = 0.12f)
  val Row = Color.White.copy(alpha = 0.10f)
  val Working = Color(0xFFCCCCCC)

  fun hex(value: String?, fallback: Color = Blue): Color = WatchColors.parse(value)?.let(::Color) ?: fallback

  fun stateTint(hex: String): Color = Color(WatchColors.stateTint(hex))

  fun soft(tint: Color): Color {
    val hsv = FloatArray(3)
    android.graphics.Color.colorToHSV(tint.toArgb(), hsv)
    hsv[1] = minOf(hsv[1], SOFT_MAX_SATURATION)
    hsv[2] = 1f
    return Color(android.graphics.Color.HSVToColor(hsv))
  }

  fun luminance(color: Color): Float = 0.2126f * color.red + 0.7152f * color.green + 0.0722f * color.blue
}

data class UiPalette(
  val title: Color,
  val label: Color,
  val attention: Color,
  val unread: Color,
  val working: Color,
  val badge: Color,
  val onBadge: Color,
) {
  companion object {
    fun of(tint: Int): UiPalette? =
      ServerPalette.of(tint)?.let {
        UiPalette(
          title = Color(it.title),
          label = Color(it.label),
          attention = Color(it.attention),
          unread = Color(it.unread),
          working = Color(it.working),
          badge = Color(it.badge),
          onBadge = Color(it.onBadge),
        )
      }
  }
}

val LocalStore = staticCompositionLocalOf<WatchStore> { error("WatchStore") }
val LocalWatchState = compositionLocalOf { WatchState() }
val LocalPalette = compositionLocalOf<UiPalette?> { null }
val LocalTint = compositionLocalOf { WatchTones.Blue }
val LocalActionScope = staticCompositionLocalOf<CoroutineScope> { error("CoroutineScope") }

val watchText: WatchText
  @Composable get() = LocalWatchState.current.text

private val OpenBotColors =
  ColorScheme(
    primary = Color(0xFFA8C8FF),
    primaryDim = Color(0xFF8AB4F8),
    primaryContainer = Color(0xFF0A84FF),
    onPrimary = Color(0xFF00315F),
    onPrimaryContainer = Color.White,
    error = Color(0xFFFF8A80),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
  )

@Composable
fun OpenBotTheme(content: @Composable () -> Unit) {
  MaterialTheme(colorScheme = OpenBotColors, content = content)
}
