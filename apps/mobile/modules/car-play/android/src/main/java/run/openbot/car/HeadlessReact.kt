package run.openbot.car

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.interfaces.fabric.ReactSurface
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.lang.ref.WeakReference

private const val MAIN_COMPONENT = "main"
internal const val CAR_SESSION_TASK = "OpenBotCarSession"
private const val WATCH_VOICE_TASK = "OpenBotWatchVoice"

object HeadlessReact {
  private val main = Handler(Looper.getMainLooper())
  private var surface: ReactSurface? = null
  @Volatile
  var windowless = false
    private set
  private var activities = 0
  private var car = false
  private var watch = false
  private var panel: WeakReference<ViewGroup>? = null
  private var appContext: Context? = null
  private var jsContext: WeakReference<ReactContext>? = null
  private var watchContext: WeakReference<ReactContext>? = null
  private val tasks = HashMap<String, Pair<WeakReference<ReactContext>, Int>>()

  fun carConnected(context: Context) {
    main.post {
      car = true
      appContext = context.applicationContext
      if (activities == 0) startSurface()
      startCarTask()
    }
  }

  fun carDisconnected() {
    main.post {
      car = false
      if (panel?.get() == null && !watch) stopSurface()
    }
  }

  fun watchConnected(context: Context) {
    main.post {
      watch = true
      appContext = context.applicationContext
      if (activities == 0) startSurface()
      startWatchTask()
    }
  }

  fun watchDisconnected() {
    main.post {
      watch = false
      if (panel?.get() == null && !car) stopSurface()
    }
  }

  fun assistantHost(container: ViewGroup?) {
    main.post {
      if (surface?.view?.parent != null || (container == null && !car && !watch)) stopSurface()
      panel = container?.let { WeakReference(it) }
      if (container != null) appContext = container.context.applicationContext
      if (activities == 0 && (car || watch || container != null)) startSurface()
    }
  }

  fun activityCreated(context: Context) {
    main.post {
      appContext = context.applicationContext
      activities += 1
      stopSurface()
    }
  }

  fun activityDestroyed() {
    main.post {
      activities = maxOf(0, activities - 1)
      if (activities == 0 && (car || watch || panel?.get() != null)) startSurface()
    }
  }

  fun jsReady(context: ReactContext) {
    main.post {
      jsContext = WeakReference(context)
      startCarTask()
    }
  }

  fun watchReady(context: ReactContext) {
    main.post {
      watchContext = WeakReference(context)
      startWatchTask()
    }
  }

  private fun startSurface() {
    if (surface != null) return
    val context = appContext ?: return
    val host = (context as? ReactApplication)?.reactHost ?: return
    val container = panel?.get()
    windowless = container == null
    val created = host.createSurface(container?.context ?: context, MAIN_COMPONENT, null)
    created.view?.let { container?.addView(it) }
    created.start()
    surface = created
  }

  private fun stopSurface() {
    windowless = false
    val current = surface ?: return
    current.view?.let { panel?.get()?.removeView(it) }
    surface = null
    current.stop()
  }

  private fun startCarTask() {
    if (car) startTask(CAR_SESSION_TASK, jsContext?.get() ?: return)
  }

  private fun startWatchTask() {
    if (watch) startTask(WATCH_VOICE_TASK, watchContext?.get() ?: return)
  }

  private fun startTask(name: String, context: ReactContext) {
    if (tasks[name]?.first?.get() === context) return
    val running = HeadlessJsTaskContext.getInstance(context)
    val id = try {
      running.startTask(HeadlessJsTaskConfig(name, Arguments.createMap(), 0, true))
    } catch (error: RuntimeException) {
      return
    }
    tasks[name] = WeakReference(context) to id
    running.addTaskEventListener(object : HeadlessJsTaskEventListener {
      override fun onHeadlessJsTaskStart(taskId: Int) = Unit

      override fun onHeadlessJsTaskFinish(taskId: Int) {
        if (taskId != id) return
        main.post {
          if (tasks[name]?.second == taskId) tasks.remove(name)
          running.removeTaskEventListener(this)
        }
      }
    })
  }
}
