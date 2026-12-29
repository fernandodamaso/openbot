package run.openbot.mobile.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.neverEqualPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

private val EDGE_MARGIN = 6.dp
private const val SMALLEST_SHARE = 0.65f

private data class RoundFit(val share: Float, val pivot: Float) {
  companion object {
    val Whole = RoundFit(share = 1f, pivot = 0.5f)
    val Hidden = RoundFit(share = 0f, pivot = 0.5f)
  }
}

@Composable
fun TransformingLazyColumnItemScope.staysInsideRound(): Modifier {
  val configuration = LocalConfiguration.current
  if (!configuration.isScreenRound) return Modifier
  var coordinates by remember { mutableStateOf<LayoutCoordinates?>(null, neverEqualPolicy()) }
  val screen = configuration.screenWidthDp.dp
  return Modifier.onGloballyPositioned { coordinates = it }.graphicsLayer {
    val center = screen.toPx() / 2
    val placed = !scrollProgress.isUnspecified
    val fit = coordinates?.takeIf { it.isAttached && placed }?.let { roundFit(it, center, center - EDGE_MARGIN.toPx()) } ?: RoundFit.Whole
    val scale = max(fit.share, SMALLEST_SHARE)
    scaleX = scale
    scaleY = scale
    alpha = ((fit.share - SMALLEST_SHARE) / (1f - SMALLEST_SHARE)).coerceIn(0f, 1f)
    transformOrigin = TransformOrigin(fit.pivot, 0.5f)
  }
}

private fun roundFit(coordinates: LayoutCoordinates, center: Float, radius: Float): RoundFit {
  val start = coordinates.localToRoot(Offset.Zero)
  val end = coordinates.localToRoot(Offset(coordinates.size.width.toFloat(), coordinates.size.height.toFloat()))
  val vertical = max(abs(start.y - center), abs(end.y - center))
  if (vertical >= radius || end.x <= start.x) return RoundFit.Hidden
  val chord = sqrt(radius * radius - vertical * vertical)
  val needed = max(abs(start.x - center), abs(end.x - center))
  if (needed <= chord) return RoundFit.Whole
  return RoundFit(share = chord / needed, pivot = (center - start.x) / (end.x - start.x))
}
