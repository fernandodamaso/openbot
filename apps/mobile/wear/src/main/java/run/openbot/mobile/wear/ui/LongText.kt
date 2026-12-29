package run.openbot.mobile.wear.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffoldDefaults
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import java.text.BreakIterator

private val TEXT_INSET = 14.dp
private val PARAGRAPH_GAP = 6.dp
private val MEASURE_SLACK = 2.dp
private const val CACHED_TEXTS = 16
private const val ELLIPSIS = "\u2026"

enum class LongTextKind { Title, Body, Small, Code }

data class TextLine(val text: String, val paragraph: String?, val startsParagraph: Boolean)

class TextLines(
  private val measurer: TextMeasurer,
  private val widthPx: Int,
  private val styles: Map<LongTextKind, TextStyle>,
) {
  private val cache = HashMap<Pair<String, LongTextKind>, List<TextLine>>()

  fun style(kind: LongTextKind): TextStyle = styles.getValue(kind)

  fun of(text: String, kind: LongTextKind): List<TextLine> {
    if (cache.size > CACHED_TEXTS) cache.clear()
    return cache.getOrPut(text to kind) { measured(text, kind) }
  }

  fun shortened(text: String, kind: LongTextKind, limit: Int): List<TextLine> {
    val lines = of(text, kind)
    if (lines.size <= limit) return lines
    val last = lines[limit - 1]
    return lines.take(limit - 1) + last.copy(text = withEllipsis(last.text, style(kind)))
  }

  private fun withEllipsis(line: String, style: TextStyle): String {
    val characters = BreakIterator.getCharacterInstance().apply { setText(line) }
    var end = characters.last()
    while (end > 0 && !fits(line.take(end).trimEnd() + ELLIPSIS, style)) end = characters.previous()
    return line.take(end).trimEnd() + ELLIPSIS
  }

  private fun fits(line: String, style: TextStyle): Boolean = measurer.measure(line, style, softWrap = false).size.width <= widthPx

  private fun measured(text: String, kind: LongTextKind): List<TextLine> {
    val sourceLines = text.lines().map(String::trimEnd)
    val paragraphs =
      if (kind == LongTextKind.Code) {
        sourceLines.dropWhile(String::isBlank).dropLastWhile(String::isBlank)
      } else {
        sourceLines.filter(String::isNotBlank)
      }
    return paragraphs.flatMapIndexed { paragraphIndex, paragraph ->
      val layout = measurer.measure(paragraph, style(kind), constraints = Constraints(maxWidth = widthPx))
      (0 until layout.lineCount).map { line ->
        TextLine(
          paragraph.substring(layout.getLineStart(line), layout.getLineEnd(line, visibleEnd = true)),
          paragraph = paragraph.takeIf { line == 0 && it.isNotBlank() },
          startsParagraph = kind != LongTextKind.Code && paragraphIndex > 0 && line == 0,
        )
      }
    }
  }
}

@Composable
fun rememberTextLines(): TextLines {
  val measurer = rememberTextMeasurer()
  val screen = LocalConfiguration.current.screenWidthDp.dp
  val padding = ScreenScaffoldDefaults.contentPadding.calculateLeftPadding(LayoutDirection.Ltr)
  val widthPx = with(LocalDensity.current) { (screen - padding * 2 - TEXT_INSET * 2 - MEASURE_SLACK).roundToPx() }
  val styles =
    mapOf(
      LongTextKind.Title to MaterialTheme.typography.titleMedium,
      LongTextKind.Body to MaterialTheme.typography.bodyMedium,
      LongTextKind.Small to MaterialTheme.typography.bodySmall,
      LongTextKind.Code to MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
    )
  return remember(measurer, widthPx, styles) { TextLines(measurer, widthPx, styles) }
}

fun TransformingLazyColumnScope.longText(
  spec: TransformationSpec,
  lines: TextLines,
  key: String,
  text: String,
  kind: LongTextKind = LongTextKind.Body,
  color: Color = Color.White,
  align: TextAlign = TextAlign.Start,
  limit: Int = Int.MAX_VALUE,
) {
  val measured = lines.shortened(text, kind, limit)
  val style = lines.style(kind).copy(color = color, textAlign = align)
  items(measured.size, key = { index -> "$key-$index" }) { index -> LineItem(spec, measured[index], style) }
}

fun TransformingLazyColumnScope.note(
  spec: TransformationSpec,
  lines: TextLines,
  key: String,
  text: String,
  color: Color = WatchTones.Secondary,
) = longText(spec, lines, key, text, LongTextKind.Small, color, TextAlign.Center)

@Composable
private fun TransformingLazyColumnItemScope.LineItem(spec: TransformationSpec, line: TextLine, style: TextStyle) {
  Text(
    text = line.text,
    modifier =
      Modifier.fillMaxWidth()
        .then(roundTextModifier(spec))
        .clearAndSetSemantics { line.paragraph?.let { contentDescription = it } }
        .padding(start = TEXT_INSET, end = TEXT_INSET, top = if (line.startsParagraph) PARAGRAPH_GAP else 0.dp)
        .then(staysInsideRound()),
    style = style,
  )
}
