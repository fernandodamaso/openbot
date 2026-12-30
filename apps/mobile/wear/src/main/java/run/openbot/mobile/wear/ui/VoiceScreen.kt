package run.openbot.mobile.wear.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.requestFocusOnHierarchyActive
import androidx.wear.compose.foundation.rotary.RotaryScrollableDefaults
import androidx.wear.compose.foundation.rotary.rotaryScrollable
import androidx.wear.compose.material3.IconButton
import androidx.wear.compose.material3.IconButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import run.openbot.mobile.wear.R
import run.openbot.mobile.wear.core.TextKey
import run.openbot.mobile.wear.core.WatchErrorCode
import run.openbot.mobile.wear.core.WatchText
import run.openbot.mobile.wear.voice.VoiceCallState
import run.openbot.mobile.wear.voice.VoiceCalls
import run.openbot.mobile.wear.voice.VoiceFailure
import run.openbot.mobile.wear.voice.VoicePhase

private val FACE = 40.dp
private val FACE_TOUCH = 48.dp
private val CONTROL = 40.dp
private const val ART_SCALE = 1.65f
private const val FADE = 0.16f
private const val WORDS_TOP = 0.15f
private const val WORDS_BOTTOM = 0.62f
private const val WORDS_WIDTH = 0.74f
private const val FACE_CENTER = 0.81f
private const val CONTROL_CENTER = 0.735f
private const val CONTROL_SIDE = 0.245f

@Composable
fun TransformingLazyColumnItemScope.TalkButton(
  spec: TransformationSpec,
  text: WatchText,
  canAct: Boolean,
  onClick: () -> Unit,
) {
  ActionButton(spec, text(TextKey.TALK), R.drawable.ui_graphic_eq, onClick, enabled = canAct)
}

private fun canRecord(context: Context): Boolean =
  context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

@Composable
fun VoiceScreen(recipient: Recipient, onDone: () -> Unit) {
  val context = LocalContext.current
  val view = LocalView.current
  val text = watchText
  var granted by remember { mutableStateOf(canRecord(context)) }
  var refused by remember { mutableStateOf(false) }
  var phoneMissing by remember { mutableStateOf(false) }
  val permission =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
      granted = allowed
      refused = !allowed
    }
  val key =
    when (recipient) {
      is Recipient.Agent -> recipient.agent.key
      is Recipient.Channel -> recipient.channel.key
    }
  LaunchedEffect(granted) {
    when {
      granted -> VoiceCalls.start(context, key, recipient is Recipient.Channel, recipient.name)
      refused -> Unit
      VoiceCalls.phoneNear(context) -> permission.launch(Manifest.permission.RECORD_AUDIO)
      else -> phoneMissing = true
    }
  }
  DisposableEffect(view) {
    view.keepScreenOn = true
    onDispose {
      view.keepScreenOn = false
      VoiceCalls.end()
    }
  }
  val call by VoiceCalls.state.collectAsStateWithLifecycle()
  val finished = call?.let { it.ended && it.error == null && it.failure == null } ?: false
  LaunchedEffect(finished) { if (finished) onDone() }
  val problem =
    when {
      refused || call?.failure == VoiceFailure.Microphone -> CallProblem(text(TextKey.VOICE_MICROPHONE))
      phoneMissing || call?.failure == VoiceFailure.Phone ->
        CallProblem(
          text.optional(TextKey.VOICE_PHONE_DETAIL) ?: text(TextKey.OFFLINE_DETAIL),
          text.optional(TextKey.VOICE_PHONE_TITLE) ?: text(TextKey.OFFLINE_TITLE),
        )
      call?.failure == VoiceFailure.Timeout -> CallProblem(text(TextKey.error(WatchErrorCode.Asleep)))
      else -> call?.error?.let { CallProblem(it) }
    }
  val phase = call?.phase ?: VoicePhase.Starting
  val aurora = AuroraVoice(phase, muted = call?.muted == true && phase == VoicePhase.Listening)
  val act = if (call?.canInterrupt == true) VoiceCalls::interrupt else VoiceCalls::sendNow
  ColorBackdrop(recipient.color, opacity = 0.16f) {
    VoiceAurora(aurora, WatchTones.hex(recipient.color))
    ScreenScaffold {
      BoxWithConstraints(Modifier.fillMaxSize()) {
        val height = maxHeight
        Box(
          Modifier.align(Alignment.TopCenter)
            .padding(top = height * WORDS_TOP)
            .size(maxWidth * WORDS_WIDTH, height * (WORDS_BOTTOM - WORDS_TOP))
            .clickable(interactionSource = null, indication = null, onClick = act),
          contentAlignment = Alignment.Center,
        ) {
          CallWords(recipient, call, problem, text)
        }
        CallControls(recipient, call, text, height, act, onDone)
      }
    }
  }
}

private data class CallProblem(val detail: String, val title: String? = null)

@Composable
private fun CallWords(recipient: Recipient, call: VoiceCallState?, problem: CallProblem?, text: WatchText) {
  val label = call?.label?.ifEmpty { null } ?: text(TextKey.VOICE_STARTING)
  when {
    problem != null ->
      Column(
        Modifier.verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
      ) {
        CallName(problem.title ?: recipient.name, maxLines = if (problem.title == null) 1 else 2)
        Text(
          problem.detail,
          style = MaterialTheme.typography.bodyExtraSmall,
          color = WatchTones.Orange,
          textAlign = TextAlign.Center,
        )
      }
    call != null && (call.caption.isNotEmpty() || call.spoken.isNotEmpty()) -> SpokenWords(call, label, recipient.color)
    else ->
      Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        CallName(recipient.name)
        Text(
          label,
          style = MaterialTheme.typography.labelMedium,
          color = WatchTones.Working,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
  }
}

@Composable
private fun CallName(name: String, maxLines: Int = 1) {
  Text(
    name,
    style = MaterialTheme.typography.titleSmall,
    maxLines = maxLines,
    overflow = TextOverflow.Ellipsis,
    textAlign = TextAlign.Center,
  )
}

@Composable
private fun SpokenWords(call: VoiceCallState, label: String, color: String) {
  val scroll = rememberScrollState()
  val focus = remember { FocusRequester() }
  val thinking = call.phase == VoicePhase.Thinking
  val earlier = Color.White.copy(alpha = 0.6f)
  val current =
    when {
      call.phase == VoicePhase.Speaking -> WatchTones.stateTint(color)
      thinking -> earlier
      else -> Color.White
    }
  Column(
    Modifier.fillMaxSize()
      .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
      .drawWithContent {
        drawContent()
        drawRect(Brush.verticalGradient(0f to Color.Transparent, FADE to Color.Black), blendMode = BlendMode.DstIn)
      }
      .requestFocusOnHierarchyActive()
      .rotaryScrollable(RotaryScrollableDefaults.behavior(scroll), focusRequester = focus, reverseDirection = true)
      .verticalScroll(scroll, reverseScrolling = true),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.Bottom),
  ) {
    Text(
      buildAnnotatedString {
        if (call.phase == VoicePhase.Speaking && call.spoken.isNotEmpty()) {
          withStyle(SpanStyle(color = earlier)) { append(call.spoken + " ") }
        }
        withStyle(SpanStyle(color = current)) { append(call.caption) }
      },
      style = MaterialTheme.typography.bodyMedium,
      textAlign = TextAlign.Center,
    )
    if (thinking) Text(label, style = MaterialTheme.typography.bodyExtraSmall, color = WatchTones.Secondary)
  }
}

@Composable
private fun CallFace(recipient: Recipient, call: VoiceCallState?) {
  val thinking = call?.phase == VoicePhase.Thinking
  val still = call == null || call.ended || call.phase == VoicePhase.Offline || (call.muted && !call.canInterrupt)
  val shown by animateFloatAsState(if (still) 0f else 1f, label = "face")
  val look by animateFloatAsState(if (thinking) 1f else 0f, label = "look")
  val store = LocalStore.current
  val agent = (recipient as? Recipient.Agent)?.agent
  val revision = LocalWatchState.current.avatarRevision
  val art =
    remember(agent?.avatar, agent?.faces, revision) {
      val idle = agent?.avatar?.let(store::picture) ?: return@remember null
      val working = agent.faces?.working?.let(store::picture) ?: return@remember null
      idle.asImageBitmap() to working.asImageBitmap()
    }
  if (art == null) {
    Box(Modifier.alpha(0.65f + 0.35f * shown)) { RecipientAvatar(recipient, FACE) }
    return
  }
  val filter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0.25f + 0.75f * shown) })
  Box(Modifier.size(FACE).alpha(0.65f + 0.35f * shown), contentAlignment = Alignment.Center) {
    listOf(art.first to 1f - look, art.second to look).forEach { (picture, opacity) ->
      Image(picture, null, Modifier.requiredSize(FACE * ART_SCALE), alpha = opacity, colorFilter = filter)
    }
  }
}

@Composable
private fun BoxScope.CallControls(
  recipient: Recipient,
  call: VoiceCallState?,
  text: WatchText,
  height: Dp,
  act: () -> Unit,
  onDone: () -> Unit,
) {
  val open = call != null && !call.ended
  val muted = call?.muted == true
  val phase = call?.phase ?: VoicePhase.Starting
  val action = text(if (phase == VoicePhase.Listening) TextKey.VOICE_SEND_NOW else TextKey.VOICE_INTERRUPT)
  val status = call?.label.orEmpty()
  Box(
    Modifier.align(Alignment.TopCenter)
      .offset(y = height * FACE_CENTER - FACE_TOUCH / 2)
      .size(FACE_TOUCH)
      .clip(CircleShape)
      .clickable(enabled = call?.canInterrupt == true || call?.canSendNow == true, role = Role.Button, onClick = act)
      .semantics {
        contentDescription = action
        stateDescription = status
      },
    contentAlignment = Alignment.Center,
  ) {}
  Box(Modifier.align(Alignment.TopCenter).offset(y = height * FACE_CENTER - FACE / 2)) { CallFace(recipient, call) }
  val top = height * CONTROL_CENTER - CONTROL / 2
  if (open) {
    ControlButton(
      if (muted) R.drawable.ui_mic_off else R.drawable.ui_mic,
      text(if (muted) TextKey.VOICE_UNMUTE else TextKey.VOICE_MUTE),
      Modifier.align(Alignment.TopCenter).offset(x = -height * CONTROL_SIDE, y = top),
      enabled = phase != VoicePhase.Starting && phase != VoicePhase.Offline,
      tint = if (muted) WatchTones.Orange else Color.White,
      onClick = VoiceCalls::toggleMute,
    )
  }
  ControlButton(
    R.drawable.ui_close,
    text(TextKey.VOICE_END),
    Modifier.align(Alignment.TopCenter).offset(x = height * CONTROL_SIDE, y = top),
    tint = WatchTones.Red,
    onClick = {
      VoiceCalls.end()
      onDone()
    },
  )
}

@Composable
private fun ControlButton(
  @DrawableRes icon: Int,
  description: String,
  modifier: Modifier,
  enabled: Boolean = true,
  tint: Color,
  onClick: () -> Unit,
) {
  IconButton(
    onClick = onClick,
    modifier = modifier.size(CONTROL).semantics { contentDescription = description },
    enabled = enabled,
    colors =
      IconButtonDefaults.filledTonalIconButtonColors(
        containerColor = Color.White.copy(alpha = 0.14f),
        contentColor = tint,
      ),
  ) {
    WatchIcon(icon, tint = tint, size = 18.dp)
  }
}
