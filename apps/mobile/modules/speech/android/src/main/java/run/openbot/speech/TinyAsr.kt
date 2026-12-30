package run.openbot.speech

import java.io.File
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import org.json.JSONArray

private const val MAXIMUM_LOADED_PACKS = 3
private const val FALLBACK_THREADS = 2

internal object TinyAsrNative {
  init {
    System.loadLibrary("openbot_tinyasr")
  }

  external fun loadPack(pack: String, detector: String, paragraphs: String, threads: Int): Long
  external fun freePack(pack: Long)
  external fun transcribe(pack: Long, language: String, samples: FloatArray): ByteArray
  external fun loadLanguageDetector(model: ByteArray, detector: ByteArray, threads: Int): Long
  external fun freeLanguageDetector(detector: Long)
  external fun detectLanguage(detector: Long, candidates: String, samples: FloatArray): String?
}

private fun fastCores(): Int? {
  val capacities = generateSequence(0) { it + 1 }
    .map { File("/sys/devices/system/cpu/cpu$it/cpu_capacity") }
    .takeWhile { it.exists() }
    .map { file -> runCatching { file.readText().trim().toInt() }.getOrDefault(0) }
    .toList()
  val largest = capacities.maxOrNull() ?: return null
  return if (largest > 0) capacities.count { it * 10 >= largest * 9 } else null
}

private fun joinWords(lines: String): String {
  val text = StringBuilder()
  for (line in lines.lineSequence()) {
    if (line.isEmpty()) continue
    val words = JSONArray(line)
    for (index in 0 until words.length()) {
      val word = words.getJSONObject(index)
      val part = word.getString("text")
      if (part.isEmpty()) continue
      val last = text.lastOrNull()
      if (last != null && last != '\n' && last != ' ' && !word.optBoolean("join")) text.append(' ')
      text.append(part)
    }
  }
  return text.trim().toString()
}

internal data class TinyAsrFiles(
  val directory: String,
  val codes: List<String>,
  val packs: List<String>,
  val paragraphs: String,
  val languageDetector: String,
  val speechDetector: String,
)

internal class TinyAsrRecognizer(private val files: TinyAsrFiles, threads: Int) : PhoneRecognizer {
  override var language = ""
  private val threads = max(1, min(threads, fastCores() ?: FALLBACK_THREADS))
  private val speechDetector = File(files.directory, files.speechDetector)
  private val packOf = files.codes.zip(files.packs).toMap()
  private val loaded = LinkedHashMap<String, Long>(MAXIMUM_LOADED_PACKS, 0.75f, true)
  private var languageDetector = 0L

  init {
    try {
      packFor(files.codes.first())
      if (files.codes.size > 1) {
        languageDetector = TinyAsrNative.loadLanguageDetector(
          File(files.directory, files.languageDetector).readBytes(),
          speechDetector.readBytes(),
          this.threads,
        )
      }
    } catch (error: Throwable) {
      release()
      throw error
    }
  }

  private fun packFor(code: String): Long {
    val name = packOf.getValue(code)
    loaded[name]?.let { return it }
    if (loaded.size >= MAXIMUM_LOADED_PACKS) loaded.remove(loaded.keys.first())?.let(TinyAsrNative::freePack)
    val pack = TinyAsrNative.loadPack(
      File(files.directory, name).absolutePath,
      speechDetector.absolutePath,
      File(files.directory, files.paragraphs).absolutePath,
      threads,
    )
    loaded[name] = pack
    return pack
  }

  private fun spokenCode(samples: FloatArray): String? {
    if (languageDetector == 0L) return files.codes.first()
    val detected = TinyAsrNative.detectLanguage(languageDetector, files.codes.joinToString(","), samples) ?: return null
    return files.codes.firstOrNull { it.lowercase(Locale.ROOT) == detected.lowercase(Locale.ROOT) } ?: files.codes.first()
  }

  override fun decode(samples: FloatArray): String {
    if (samples.isEmpty()) return ""
    val code = spokenCode(samples) ?: return ""
    return joinWords(String(TinyAsrNative.transcribe(packFor(code), code, samples), Charsets.UTF_8))
  }

  override fun release() {
    loaded.values.forEach(TinyAsrNative::freePack)
    loaded.clear()
    if (languageDetector != 0L) TinyAsrNative.freeLanguageDetector(languageDetector)
    languageDetector = 0L
  }
}
