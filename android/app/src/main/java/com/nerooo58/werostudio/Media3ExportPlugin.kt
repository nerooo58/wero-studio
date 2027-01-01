package com.nerooo58.werostudio

import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.provider.MediaStore
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.Base64
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.OverlaySettings
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.common.collect.ImmutableList
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Wero Studio Media3ExportPlugin
 *
 * Zero-copy GPU video export powered by AndroidX Media3 Transformer:
 * - Video frames flow directly from hardware MediaCodec decoder -> GPU Surface -> hardware MediaCodec encoder.
 * - Zero per-frame toDataURL / Base64 bridge traffic across WebView <-> Native.
 * - Static template/image scenes feed directly via MediaItem.setImageDurationMs().
 * - Scene titles/subtitles/cards render ONCE per scene to a transparent PNG overlay
 *   and composite on GPU via OverlayEffect + BitmapOverlay.
 * - Strict 2 GB RAM safety (SM-T510): overlay bitmaps decode lazily for their active
 *   [startUs..endUs] window and are recycled immediately when exiting or releasing.
 * - Emits progress events every 500 ms via transformer.getProgress(progressHolder).
 */
@OptIn(UnstableApi::class)
@CapacitorPlugin(name = "Media3Export")
class Media3ExportPlugin : Plugin() {

    companion object {
        private const val TAG = "Media3Export"
        private const val RELATIVE_MOVIES_DIR = "Movies/Wero Studio"
        private const val PROGRESS_POLL_INTERVAL_MS = 500L
        private const val MIN_VALID_BYTES = 1024L
        private const val MAX_STAGED_AGE_MS = 60L * 60L * 1000L

        private fun safeRecycle(bmp: Bitmap?) {
            try {
                if (bmp != null && !bmp.isRecycled) {
                    bmp.recycle()
                }
            } catch (_: Exception) {
            }
        }

        private fun deleteRecursivelyQuietly(file: File?) {
            if (file == null || !file.exists()) return
            try {
                file.deleteRecursively()
            } catch (_: Exception) {
            }
        }

        private fun sanitizeToken(raw: String): String {
            return raw.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(80).ifEmpty { "item" }
        }

        private fun ensureEvenDimension(value: Int, fallback: Int): Int {
            val safe = if (value > 0) value else fallback
            return (safe and 1.inv()).coerceAtLeast(2)
        }

        private fun normalizeFileName(raw: String?): String {
            val cleaned = raw.orEmpty()
                .replace(Regex("[/\\\\:*?\"<>|]"), "_")
                .trim()
                .ifEmpty { "wero_studio_${System.currentTimeMillis()}.mp4" }
            return if (cleaned.lowercase().endsWith(".mp4")) cleaned else "$cleaned.mp4"
        }

        private fun parseLocalUri(raw: String): Uri {
            val trimmed = raw.trim()
            return if (trimmed.startsWith("/")) {
                Uri.fromFile(File(trimmed))
            } else {
                Uri.parse(trimmed)
            }
        }

        private fun fileFromUriOrPath(raw: String?): File? {
            if (raw.isNullOrBlank()) return null
            val trimmed = raw.trim()
            return when {
                trimmed.startsWith("file://") -> {
                    val path = Uri.parse(trimmed).path ?: return null
                    File(path)
                }
                trimmed.startsWith("/") -> File(trimmed)
                else -> null
            }
        }

        /**
         * Streams a lightweight 44.1 kHz mono 16-bit PCM silent WAV file using a single 4 KB zero buffer.
         * Used to represent audio timeline gaps safely under androidx.media3:1.6.1 without relying on addGap().
         */
        private fun writeSilentWavFile(target: File, durationMs: Long): File {
            val sampleRate = 44100
            val channels = 1
            val bitsPerSample = 16
            val bytesPerSample = bitsPerSample / 8
            val totalSamples = ((durationMs.coerceAtLeast(10L) * sampleRate) / 1000L).coerceAtLeast(1L)
            val dataBytes = totalSamples * channels * bytesPerSample
            val riffChunkSize = 36L + dataBytes
            val byteRate = sampleRate * channels * bytesPerSample
            val blockAlign = channels * bytesPerSample

            fun writeLeInt(out: BufferedOutputStream, value: Int) {
                out.write(value and 0xFF)
                out.write((value ushr 8) and 0xFF)
                out.write((value ushr 16) and 0xFF)
                out.write((value ushr 24) and 0xFF)
            }

            fun writeLeShort(out: BufferedOutputStream, value: Int) {
                out.write(value and 0xFF)
                out.write((value ushr 8) and 0xFF)
            }

            BufferedOutputStream(FileOutputStream(target), 8 * 1024).use { out ->
                out.write("RIFF".toByteArray(Charsets.US_ASCII))
                writeLeInt(out, riffChunkSize.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())
                out.write("WAVE".toByteArray(Charsets.US_ASCII))
                out.write("fmt ".toByteArray(Charsets.US_ASCII))
                writeLeInt(out, 16) // PCM fmt chunk size
                writeLeShort(out, 1) // AudioFormat = PCM
                writeLeShort(out, channels)
                writeLeInt(out, sampleRate)
                writeLeInt(out, byteRate)
                writeLeShort(out, blockAlign)
                writeLeShort(out, bitsPerSample)
                out.write("data".toByteArray(Charsets.US_ASCII))
                writeLeInt(out, dataBytes.coerceAtMost(Int.MAX_VALUE.toLong()).toInt())

                val zeros = ByteArray(4096)
                var remaining = dataBytes
                while (remaining > 0L) {
                    val toWrite = minOf(remaining, zeros.size.toLong()).toInt()
                    out.write(zeros, 0, toWrite)
                    remaining -= toWrite
                }
                out.flush()
            }
            return target
        }

        private fun parseHexColor(raw: String?, fallback: Int): Int {
            if (raw.isNullOrBlank()) return fallback
            val trimmed = raw.trim()
            return try {
                if (trimmed.length == 4 && trimmed.startsWith("#")) {
                    val r = trimmed[1]
                    val g = trimmed[2]
                    val b = trimmed[3]
                    Color.parseColor("#$r$r$g$g$b$b")
                } else {
                    Color.parseColor(trimmed)
                }
            } catch (_: Exception) {
                fallback
            }
        }

        private fun withAlpha(color: Int, alpha01: Float): Int {
            val a = (alpha01.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(0, 255)
            return (color and 0x00FFFFFF) or (a shl 24)
        }

        private fun easeOutCubic(t: Float): Float {
            val c = t.coerceIn(0f, 1f)
            val inv = 1f - c
            return 1f - inv * inv * inv
        }

        private fun easeInQuad(t: Float): Float {
            val c = t.coerceIn(0f, 1f)
            return c * c
        }

        private fun contrastTextFor(bgColor: Int): Int {
            val r = Color.red(bgColor) / 255.0
            val g = Color.green(bgColor) / 255.0
            val b = Color.blue(bgColor) / 255.0
            val lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            return if (lum > 0.56) Color.rgb(15, 23, 42) else Color.WHITE
        }

        private val TURKISH_LOCALE = Locale("tr", "TR")
    }

    private interface ManagedOverlay {
        fun forceReleaseAll()
    }

    private class SubtitleWordSpec(
        val text: String,
        val startUs: Long,
        val endUs: Long
    )

    private class SubtitleCueSpec(
        val text: String,
        val startUs: Long,
        val endUs: Long,
        val color: Int,
        val activeColor: Int,
        val boxColor: Int,
        val fontSizePx: Float,
        val positionY: String,
        val preset: String,
        val words: List<SubtitleWordSpec>
    )

    private class SceneManifestSpec(
        val sceneId: String,
        val templateId: Int,
        val durationUs: Long,
        val transition: String,
        val transitionDurationUs: Long,
        val bgColor: Int,
        val accentColor: Int,
        val textColor: Int,
        val mutedColor: Int,
        val drawTextOverlay: Boolean,
        val title: String,
        val subtitle: String,
        val kicker: String,
        val cues: List<SubtitleCueSpec>
    ) {
        fun hasAnyDynamicEffect(): Boolean {
            if (transition != "none" && transitionDurationUs > 0L) return true
            if (drawTextOverlay && (title.isNotBlank() || subtitle.isNotBlank())) return true
            if (cues.isNotEmpty()) return true
            // Enable subtle exit fade for scenes >= 0.9s
            return durationUs >= 900_000L
        }
    }

    /**
     * Single shared 2-buffer reusable Bitmap + Canvas pool per export session.
     * - Zero per-frame Bitmap.createBitmap(...) allocations (2 GB RAM SM-T510 safe).
     * - Ping-pongs between 2 buffers ONLY when dirty so Media3 BitmapOverlay always
     *   detects a new Bitmap reference on animated frames, while static intermediate frames
     *   return the exact same cached Bitmap reference with zero GPU re-upload.
     * - Gracefully degrades to a single buffer if an OutOfMemoryError occurs.
     */
    private class OverlayCanvasPool(
        val width: Int,
        val height: Int
    ) {
        private var bufA: Bitmap? = null
        private var canvasA: Canvas? = null
        private var bufB: Bitmap? = null
        private var canvasB: Canvas? = null
        private var stub: Bitmap? = null
        private var lastIdx: Int = -1
        @Volatile
        private var released = false

        @Synchronized
        fun getTransparentStub(): Bitmap {
            val existing = stub
            if (existing != null && !existing.isRecycled) return existing
            val bmp = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            bmp.eraseColor(Color.TRANSPARENT)
            stub = bmp
            return bmp
        }

        @Synchronized
        fun acquireNextWriteSlot(): Pair<Bitmap, Canvas>? {
            if (released) return null
            val targetIdx = if (lastIdx == 0) 1 else 0
            try {
                if (targetIdx == 0) {
                    var b = bufA
                    if (b == null || b.isRecycled) {
                        b = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                        bufA = b
                        canvasA = Canvas(b)
                    }
                    lastIdx = 0
                    return Pair(b, canvasA ?: Canvas(b).also { canvasA = it })
                } else {
                    var b = bufB
                    if (b == null || b.isRecycled) {
                        b = try {
                            Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                        } catch (_: OutOfMemoryError) {
                            System.gc()
                            // Single-buffer fallback under extreme memory pressure
                            bufA?.let { existingA ->
                                if (!existingA.isRecycled) {
                                    lastIdx = 0
                                    return Pair(existingA, canvasA ?: Canvas(existingA).also { canvasA = it })
                                }
                            }
                            return null
                        }
                        bufB = b
                        canvasB = Canvas(b)
                    }
                    lastIdx = 1
                    return Pair(b, canvasB ?: Canvas(b).also { canvasB = it })
                }
            } catch (_: OutOfMemoryError) {
                System.gc()
                return null
            } catch (_: Exception) {
                return null
            }
        }

        @Synchronized
        fun releaseAll() {
            released = true
            safeRecycle(bufA)
            safeRecycle(bufB)
            safeRecycle(stub)
            bufA = null
            canvasA = null
            bufB = null
            canvasB = null
            stub = null
            lastIdx = -1
        }
    }

    /**
     * Dynamic GPU-composited scene overlay rendered on Android Canvas directly from presentationTimeUs:
     * - Entry animation (0.0s - 0.6s): fade-in + soft upward translateY + subtle scale.
     * - Exit animation (last 0.4s): smooth fade-out.
     * - Transitions: fade veil or expanding center irisCircle mask.
     * - Moving karaoke subtitles: active cue pop/fade-in + word-by-word highlight.
     * - Dirty-flag caching skips redraw & texture upload completely on static intermediate frames.
     */
    private class DynamicSceneCanvasOverlay(
        private val manifest: SceneManifestSpec,
        private val pool: OverlayCanvasPool
    ) : BitmapOverlay(), ManagedOverlay {

        private val width: Float = pool.width.toFloat()
        private val height: Float = pool.height.toFloat()
        private val isPortrait: Boolean = pool.height > pool.width
        private val logicalW: Float = if (isPortrait) 1080f else 1920f
        private val logicalH: Float = if (isPortrait) 1920f else 1080f
        private val uiScale: Float = min(width / logicalW, height / logicalH).coerceAtLeast(0.4f)

        private val ENTER_US = 600_000L
        private val EXIT_US = 400_000L
        private val SUB_POP_US = 140_000L

        private val hiddenSettings: OverlaySettings = StaticOverlaySettings.Builder()
            .setAlphaScale(0f)
            .build()

        private val visibleSettings: OverlaySettings = StaticOverlaySettings.Builder()
            .setAlphaScale(1f)
            .setBackgroundFrameAnchor(0f, 0f)
            .setOverlayFrameAnchor(0f, 0f)
            .build()

        private val veilPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val cardPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
        private val accentPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        private val subTextPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
        }
        private val kickerPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        private val captionFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
            style = Paint.Style.FILL
        }
        private val captionStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
            style = Paint.Style.STROKE
            strokeJoin = Paint.Join.ROUND
            strokeMiter = 2f
        }
        private val irisPath = Path()
        private val rectTmp = RectF()
        private val boldWordsBuffer = ArrayList<String>(12)
        private val rowWidthsBuffer = FloatArray(4)

        @Volatile
        private var baseOffsetUs: Long = C.TIME_UNSET
        @Volatile
        private var lastStateKey: Long = Long.MIN_VALUE
        @Volatile
        private var lastBitmap: Bitmap? = null
        @Volatile
        private var released = false

        private fun resolveLocalUs(presentationTimeUs: Long): Long {
            if (presentationTimeUs < 0L) return 0L
            if (baseOffsetUs == C.TIME_UNSET) {
                baseOffsetUs = presentationTimeUs
            }
            return (presentationTimeUs - baseOffsetUs).coerceAtLeast(0L)
        }

        private fun findActiveCueIndex(localUs: Long): Int {
            val cues = manifest.cues
            for (i in cues.indices.reversed()) {
                val c = cues[i]
                if (localUs >= c.startUs - 15_000L && localUs <= c.endUs + 15_000L) {
                    return i
                }
            }
            return -1
        }

        private fun findActiveWordIndex(cue: SubtitleCueSpec, localUs: Long): Int {
            val words = cue.words
            if (words.isEmpty()) return -1
            for (i in words.indices.reversed()) {
                val w = words[i]
                if (localUs >= w.startUs - 15_000L && localUs <= w.endUs + 15_000L) {
                    return i
                }
            }
            for (i in words.indices.reversed()) {
                if (localUs >= words[i].startUs - 15_000L) {
                    return i
                }
            }
            return 0
        }

        private fun computeFrameNeeds(localUs: Long): FrameEval {
            val transDur = manifest.transitionDurationUs
            val inTransition = manifest.transition != "none" && transDur > 0L && localUs < transDur
            val transQ = if (inTransition) {
                ((localUs.toFloat() / transDur.toFloat()) * 32f).roundToInt().coerceIn(0, 31)
            } else {
                32
            }

            val hasText = manifest.drawTextOverlay && (manifest.title.isNotBlank() || manifest.subtitle.isNotBlank())
            val enterQ = if (hasText && localUs < ENTER_US) {
                ((localUs.toFloat() / ENTER_US.toFloat()) * 24f).roundToInt().coerceIn(0, 23)
            } else {
                24
            }

            val allowExit = manifest.durationUs >= 900_000L
            val exitStartUs = (manifest.durationUs - EXIT_US).coerceAtLeast(0L)
            val inExit = allowExit && localUs >= exitStartUs
            val exitQ = if (inExit) {
                (((localUs - exitStartUs).toFloat() / EXIT_US.toFloat()) * 16f).roundToInt().coerceIn(1, 16)
            } else {
                0
            }

            val cueIdx = findActiveCueIndex(localUs)
            var cuePopQ = 0
            var activeWordIdx = -1
            var wordPopQ = 0
            if (cueIdx >= 0) {
                val cue = manifest.cues[cueIdx]
                val ageUs = (localUs - cue.startUs).coerceAtLeast(0L)
                cuePopQ = if (ageUs < SUB_POP_US) {
                    ((ageUs.toFloat() / SUB_POP_US.toFloat()) * 8f).roundToInt().coerceIn(0, 7)
                } else {
                    8
                }
                activeWordIdx = findActiveWordIndex(cue, localUs)
                if (activeWordIdx >= 0 && activeWordIdx < cue.words.size) {
                    val w = cue.words[activeWordIdx]
                    val wAge = (localUs - w.startUs).coerceAtLeast(0L)
                    val wSpan = max(80_000L, w.endUs - w.startUs)
                    val wP = (wAge.toFloat() / wSpan.toFloat()) * 3.4f
                    wordPopQ = (wP.coerceIn(0f, 1f) * 6f).roundToInt().coerceIn(0, 6)
                }
            }

            val needsDraw = inTransition || hasText || inExit || cueIdx >= 0
            // Pack quantized state into a single Long key so static intermediate frames hit cache cleanly
            val stateKey = (transQ.toLong() and 0x3F) or
                ((enterQ.toLong() and 0x3F) shl 6) or
                ((exitQ.toLong() and 0x1F) shl 12) or
                (((cueIdx + 1).toLong() and 0x3FF) shl 17) or
                ((cuePopQ.toLong() and 0x0F) shl 27) or
                (((activeWordIdx + 1).toLong() and 0x3F) shl 31) or
                ((wordPopQ.toLong() and 0x0F) shl 37)

            return FrameEval(
                needsDraw = needsDraw,
                inTransition = inTransition,
                transProgress = if (inTransition) (localUs.toFloat() / transDur.toFloat()).coerceIn(0f, 1f) else 1f,
                hasText = hasText,
                enterProgress = if (hasText) (localUs.toFloat() / ENTER_US.toFloat()).coerceIn(0f, 1f) else 1f,
                inExit = inExit,
                exitProgress = if (inExit) ((localUs - exitStartUs).toFloat() / EXIT_US.toFloat()).coerceIn(0f, 1f) else 0f,
                cueIdx = cueIdx,
                cuePopProgress = if (cueIdx >= 0) (cuePopQ.toFloat() / 8f).coerceIn(0f, 1f) else 0f,
                activeWordIdx = activeWordIdx,
                wordPopProgress = (wordPopQ.toFloat() / 6f).coerceIn(0f, 1f),
                stateKey = stateKey
            )
        }

        private class FrameEval(
            val needsDraw: Boolean,
            val inTransition: Boolean,
            val transProgress: Float,
            val hasText: Boolean,
            val enterProgress: Float,
            val inExit: Boolean,
            val exitProgress: Float,
            val cueIdx: Int,
            val cuePopProgress: Float,
            val activeWordIdx: Int,
            val wordPopProgress: Float,
            val stateKey: Long
        )

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            if (released) return hiddenSettings
            val localUs = resolveLocalUs(presentationTimeUs)
            val eval = computeFrameNeeds(localUs)
            return if (eval.needsDraw) visibleSettings else hiddenSettings
        }

        override fun getBitmap(presentationTimeUs: Long): Bitmap {
            if (released) return pool.getTransparentStub()
            val localUs = resolveLocalUs(presentationTimeUs)
            val eval = computeFrameNeeds(localUs)
            if (!eval.needsDraw) {
                return pool.getTransparentStub()
            }

            // Static intermediate frame: skip Canvas redraw & reuse exact cached Bitmap reference!
            val cached = lastBitmap
            if (eval.stateKey == lastStateKey && cached != null && !cached.isRecycled) {
                return cached
            }

            val slot = pool.acquireNextWriteSlot() ?: return cached ?: pool.getTransparentStub()
            val bmp = slot.first
            val canvas = slot.second

            bmp.eraseColor(Color.TRANSPARENT)

            // 1. Animated Title / Subtitle Overlay Card (video scenes)
            if (eval.hasText) {
                val cueIsBottom = eval.cueIdx >= 0 && manifest.cues[eval.cueIdx].positionY == "bottom"
                drawAnimatedTextCard(canvas, eval, cueIsBottom)
            }

            // 2. Animated Word-by-Word Subtitles (both image & video scenes)
            if (eval.cueIdx >= 0) {
                drawAnimatedSubtitleCue(canvas, manifest.cues[eval.cueIdx], eval)
            }

            // 3. Scene Entry Transition (fade / irisCircle)
            if (eval.inTransition) {
                val eased = easeOutCubic(eval.transProgress)
                if (manifest.transition == "irisCircle") {
                    val cx = width * 0.5f
                    val cy = height * 0.5f
                    val maxRadius = hypot(cx.toDouble(), cy.toDouble()).toFloat() * 1.05f
                    val radius = (eased * maxRadius).coerceAtLeast(1f)
                    irisPath.reset()
                    irisPath.fillType = Path.FillType.INVERSE_EVEN_ODD
                    irisPath.addCircle(cx, cy, radius, Path.Direction.CW)
                    veilPaint.color = withAlpha(manifest.bgColor, 1f)
                    canvas.save()
                    canvas.clipRect(0f, 0f, width, height)
                    canvas.drawPath(irisPath, veilPaint)
                    canvas.restore()
                } else {
                    val veilAlpha = (1f - eased).coerceIn(0f, 1f)
                    if (veilAlpha > 0.01f) {
                        veilPaint.color = withAlpha(manifest.bgColor, veilAlpha)
                        canvas.drawRect(0f, 0f, width, height, veilPaint)
                    }
                }
            }

            // 4. Subtle Exit Fade (last 0.4s)
            if (eval.inExit) {
                val exitVeil = easeInQuad(eval.exitProgress) * (if (eval.hasText) 0.25f else 0.36f)
                if (exitVeil > 0.01f) {
                    veilPaint.color = withAlpha(manifest.bgColor, exitVeil)
                    canvas.drawRect(0f, 0f, width, height, veilPaint)
                }
            }

            lastStateKey = eval.stateKey
            lastBitmap = bmp
            return bmp
        }

        private fun drawAnimatedTextCard(canvas: Canvas, eval: FrameEval, avoidBottomSubtitle: Boolean) {
            val enterEased = easeOutCubic(eval.enterProgress)
            val exitEased = if (eval.inExit) easeInQuad(eval.exitProgress) else 0f
            val alpha = (enterEased * (1f - exitEased)).coerceIn(0f, 1f)
            if (alpha <= 0.02f) return

            val translateY = (1f - enterEased) * (height * 0.032f) - exitEased * (height * 0.012f)
            val scale = 0.94f + 0.06f * enterEased

            val padX = (if (isPortrait) 38f else 42f) * uiScale
            val padY = (if (isPortrait) 26f else 24f) * uiScale
            val maxCardW = width * (if (isPortrait) 0.84f else 0.62f)
            val contentW = (maxCardW - padX * 2f - 18f * uiScale).roundToInt().coerceAtLeast(120)

            val kickerText = manifest.kicker.trim()
            val titleText = manifest.title.trim()
            val subText = manifest.subtitle.trim()

            kickerPaint.textSize = (if (isPortrait) 24f else 21f) * uiScale
            kickerPaint.color = withAlpha(manifest.accentColor, alpha)

            titlePaint.textSize = (if (isPortrait) 48f else 44f) * uiScale
            titlePaint.color = withAlpha(Color.WHITE, alpha)

            subTextPaint.textSize = (if (isPortrait) 30f else 27f) * uiScale
            subTextPaint.color = withAlpha(Color.rgb(226, 232, 240), alpha * 0.92f)

            @Suppress("DEPRECATION")
            val titleLayout = if (titleText.isNotEmpty()) {
                StaticLayout(titleText, titlePaint, contentW, Layout.Alignment.ALIGN_NORMAL, 1.12f, 0f, false)
            } else {
                null
            }

            @Suppress("DEPRECATION")
            val subLayout = if (subText.isNotEmpty()) {
                StaticLayout(subText, subTextPaint, contentW, Layout.Alignment.ALIGN_NORMAL, 1.15f, 0f, false)
            } else {
                null
            }

            val kickerH = if (kickerText.isNotEmpty()) kickerPaint.textSize * 1.45f else 0f
            val titleH = titleLayout?.height?.toFloat() ?: 0f
            val subH = subLayout?.height?.toFloat() ?: 0f
            val gapAfterTitle = if (titleH > 0f && subH > 0f) 10f * uiScale else 0f

            val totalContentH = kickerH + titleH + gapAfterTitle + subH
            val cardH = totalContentH + padY * 2f
            val cardW = maxCardW
            val cardX = if (isPortrait) (width - cardW) * 0.5f else width * 0.055f
            val bottomOffsetRatio = when {
                avoidBottomSubtitle && isPortrait -> 0.255f
                avoidBottomSubtitle -> 0.235f
                isPortrait -> 0.145f
                else -> 0.085f
            }
            val cardY = height - height * bottomOffsetRatio - cardH
            val cornerR = 22f * uiScale

            canvas.save()
            canvas.translate(cardX + cardW * 0.5f, cardY + cardH * 0.5f + translateY)
            canvas.scale(scale, scale)
            canvas.translate(-cardW * 0.5f, -cardH * 0.5f)

            // Frosted dark glass card backdrop for guaranteed readability over any video footage
            rectTmp.set(0f, 0f, cardW, cardH)
            cardPaint.color = withAlpha(Color.rgb(10, 14, 22), 0.78f * alpha)
            canvas.drawRoundRect(rectTmp, cornerR, cornerR, cardPaint)

            strokePaint.color = withAlpha(Color.WHITE, 0.16f * alpha)
            strokePaint.strokeWidth = max(1.5f, 2f * uiScale)
            canvas.drawRoundRect(rectTmp, cornerR, cornerR, strokePaint)

            // Crisp left accent bar
            val barW = max(5f, 7f * uiScale)
            rectTmp.set(16f * uiScale, padY, 16f * uiScale + barW, cardH - padY)
            accentPaint.color = withAlpha(manifest.accentColor, alpha)
            canvas.drawRoundRect(rectTmp, barW * 0.5f, barW * 0.5f, accentPaint)

            val textX = padX + barW + 8f * uiScale
            var cursorY = padY

            if (kickerText.isNotEmpty()) {
                canvas.drawText(kickerText.uppercase(TURKISH_LOCALE), textX, cursorY + kickerPaint.textSize, kickerPaint)
                cursorY += kickerH
            }
            if (titleLayout != null) {
                canvas.save()
                canvas.translate(textX, cursorY)
                titleLayout.draw(canvas)
                canvas.restore()
                cursorY += titleH + gapAfterTitle
            }
            if (subLayout != null) {
                canvas.save()
                canvas.translate(textX, cursorY)
                subLayout.draw(canvas)
                canvas.restore()
            }

            canvas.restore()
        }

        private fun drawAnimatedSubtitleCue(canvas: Canvas, cue: SubtitleCueSpec, eval: FrameEval) {
            val cueAlpha = easeOutCubic(eval.cuePopProgress).coerceIn(0f, 1f)
            if (cueAlpha <= 0.02f) return
            val cueScale = 0.92f + 0.08f * cueAlpha

            val words = cue.words
            val isUpper = cue.preset == "shorts_bold"
            val maxSafeW = width * 0.78f
            var fontSize = (cue.fontSizePx * uiScale).coerceIn(18f, 92f * uiScale)

            boldWordsBuffer.clear()
            if (words.isNotEmpty()) {
                for (w in words) {
                    boldWordsBuffer.add(if (isUpper) w.text.uppercase(TURKISH_LOCALE) else w.text)
                }
            } else {
                val split = cue.text.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                for (s in split) {
                    boldWordsBuffer.add(if (isUpper) s.uppercase(TURKISH_LOCALE) else s)
                }
            }
            if (boldWordsBuffer.isEmpty()) return

            captionFillPaint.textSize = fontSize
            var spaceW = captionFillPaint.measureText(" ") * 1.15f

            // Measure and shrink font if a single row overflows safe width
            var totalSingleRowW = 0f
            for (i in boldWordsBuffer.indices) {
                val w = captionFillPaint.measureText(boldWordsBuffer[i]) * (if (i == eval.activeWordIdx) 1.12f else 1f)
                totalSingleRowW += w + (if (i > 0) spaceW else 0f)
            }
            if (totalSingleRowW > maxSafeW * 1.85f && fontSize > 18f) {
                fontSize = max(18f, fontSize * ((maxSafeW * 1.85f) / totalSingleRowW))
                captionFillPaint.textSize = fontSize
                spaceW = captionFillPaint.measureText(" ") * 1.15f
            }

            // Build up to 2 balanced rows
            val rows = ArrayList<List<Int>>(2)
            var currentRow = ArrayList<Int>(boldWordsBuffer.size)
            var rowW = 0f
            for (i in boldWordsBuffer.indices) {
                val padExtra = if (cue.preset == "box_highlight" && i == eval.activeWordIdx) fontSize * 0.36f else 0f
                val ww = captionFillPaint.measureText(boldWordsBuffer[i]) * (if (i == eval.activeWordIdx) 1.12f else 1f) + padExtra
                val nextW = if (currentRow.isEmpty()) ww else rowW + spaceW + ww
                if (currentRow.isNotEmpty() && nextW > maxSafeW && rows.isEmpty()) {
                    rows.add(currentRow)
                    rowWidthsBuffer[0] = rowW
                    currentRow = ArrayList()
                    currentRow.add(i)
                    rowW = ww
                } else {
                    currentRow.add(i)
                    rowW = nextW
                }
            }
            if (currentRow.isNotEmpty()) {
                val idx = rows.size
                rows.add(currentRow)
                if (idx < rowWidthsBuffer.size) rowWidthsBuffer[idx] = rowW
            }

            val lineHeight = fontSize * 1.32f
            val totalBlockH = rows.size * lineHeight
            val topY = when (cue.positionY) {
                "top" -> (if (isPortrait) 185f else 96f) * uiScale
                "center" -> (height - totalBlockH) * 0.5f
                else -> {
                    val bottomClearance = (if (isPortrait) 250f else 112f) * uiScale
                    height - bottomClearance - totalBlockH
                }
            }

            var widestRow = 0f
            for (r in rows.indices) {
                if (rowWidthsBuffer[r] > widestRow) widestRow = rowWidthsBuffer[r]
            }

            val boxPadX = fontSize * 0.36f
            val boxPadY = fontSize * 0.2f
            val barW = min(width - 48f * uiScale, widestRow + boxPadX * 2.2f)
            val barH = totalBlockH + boxPadY * 1.4f
            val barX = (width - barW) * 0.5f
            val barY = topY - boxPadY * 0.7f
            val centerX = width * 0.5f
            val centerY = topY + totalBlockH * 0.5f

            canvas.save()
            canvas.translate(centerX, centerY)
            canvas.scale(cueScale, cueScale)
            canvas.translate(-centerX, -centerY)

            if (cue.preset == "clean_bar") {
                val rad = min(26f * uiScale, fontSize * 0.42f)
                rectTmp.set(barX, barY, barX + barW, barY + barH)
                cardPaint.color = withAlpha(cue.boxColor, 0.84f * cueAlpha)
                canvas.drawRoundRect(rectTmp, rad, rad, cardPaint)
                strokePaint.color = withAlpha(Color.WHITE, 0.14f * cueAlpha)
                strokePaint.strokeWidth = max(1.5f, 2f * uiScale)
                canvas.drawRoundRect(rectTmp, rad, rad, strokePaint)
            }

            val strokeW = max(4f, fontSize * 0.15f)
            captionStrokePaint.textSize = fontSize
            captionStrokePaint.strokeWidth = strokeW
            val fm = captionFillPaint.fontMetrics
            val textCenterOffset = -(fm.ascent + fm.descent) * 0.5f

            for (r in rows.indices) {
                val rowIndices = rows[r]
                val rowCenterY = topY + r * lineHeight + lineHeight * 0.5f
                val thisRowW = rowWidthsBuffer[r]
                var cursorX = (width - thisRowW) * 0.5f

                for (pos in rowIndices.indices) {
                    val wordIdx = rowIndices[pos]
                    val display = boldWordsBuffer[wordIdx]
                    val isActive = wordIdx == eval.activeWordIdx
                    val baseW = captionFillPaint.measureText(display)
                    val boxExtra = if (cue.preset == "box_highlight" && isActive) fontSize * 0.36f else 0f
                    val slotW = baseW * (if (isActive) 1.12f else 1f) + boxExtra
                    val wordCenterX = cursorX + slotW * 0.5f

                    val popBoost = if (isActive) {
                        val maxBoost = if (cue.preset == "neon_pop") 0.14f else 0.12f
                        1f + maxBoost * easeOutCubic(eval.wordPopProgress)
                    } else {
                        1f
                    }

                    canvas.save()
                    canvas.translate(wordCenterX, rowCenterY)
                    canvas.scale(popBoost, popBoost)

                    if (cue.preset == "box_highlight" && isActive) {
                        val pillW = baseW + fontSize * 0.44f
                        val pillH = fontSize * 1.16f
                        val pillRad = min(18f * uiScale, fontSize * 0.28f)
                        rectTmp.set(-pillW * 0.5f, -pillH * 0.5f, pillW * 0.5f, pillH * 0.5f)
                        cardPaint.color = withAlpha(cue.activeColor, cueAlpha)
                        canvas.drawRoundRect(rectTmp, pillRad, pillRad, cardPaint)
                        captionFillPaint.color = withAlpha(contrastTextFor(cue.activeColor), cueAlpha)
                        canvas.drawText(display, 0f, textCenterOffset, captionFillPaint)
                    } else {
                        if (cue.preset != "clean_bar") {
                            captionStrokePaint.color = withAlpha(Color.rgb(10, 12, 18), 0.92f * cueAlpha)
                            canvas.drawText(display, 0f, textCenterOffset, captionStrokePaint)
                        }
                        captionFillPaint.color = withAlpha(if (isActive) cue.activeColor else cue.color, cueAlpha)
                        canvas.drawText(display, 0f, textCenterOffset, captionFillPaint)
                    }

                    canvas.restore()
                    cursorX += slotW + (if (pos < rowIndices.size - 1) spaceW else 0f)
                }
            }

            canvas.restore()
        }

        override fun forceReleaseAll() {
            released = true
            lastBitmap = null
            lastStateKey = Long.MIN_VALUE
        }

        override fun release() {
            super.release()
            forceReleaseAll()
        }
    }

    private fun parseSceneManifest(obj: JSONObject, fallbackDurationMs: Long): SceneManifestSpec? {
        val mObj = obj.optJSONObject("manifest") ?: return null
        val startMs = mObj.optDouble("startMs", 0.0).toLong().coerceAtLeast(0L)
        val endMs = mObj.optDouble("endMs", (startMs + fallbackDurationMs).toDouble()).toLong()
            .coerceAtLeast(startMs + 100L)
        val durationUs = max(100_000L, (endMs - startMs) * 1000L)
        val transition = mObj.optString("transition", "none").trim()
        val transitionDurationUs = if (transition == "none") {
            0L
        } else {
            mObj.optDouble("transitionDurationMs", 500.0).toLong().coerceIn(0L, 1200L) * 1000L
        }
        val bgColor = parseHexColor(mObj.optString("bgColor", "#08090B"), Color.rgb(8, 9, 11))
        val accentColor = parseHexColor(mObj.optString("accentColor", "#06B6D4"), Color.rgb(6, 182, 212))
        val textColor = parseHexColor(mObj.optString("textColor", "#F2F4F7"), Color.rgb(242, 244, 247))
        val mutedColor = parseHexColor(mObj.optString("mutedColor", "#8A92A2"), Color.rgb(138, 146, 162))
        val drawTextOverlay = mObj.optBoolean("drawTextOverlay", false)

        val textObj = mObj.optJSONObject("text")
        val title = textObj?.optString("title", "")?.trim().orEmpty()
        val subtitle = textObj?.optString("subtitle", "")?.trim().orEmpty()
        val kicker = textObj?.optString("kicker", "")?.trim().orEmpty()

        val cues = mutableListOf<SubtitleCueSpec>()
        val subArr = mObj.optJSONArray("subtitles")
        if (subArr != null) {
            for (sIdx in 0 until subArr.length()) {
                val cObj = subArr.optJSONObject(sIdx) ?: continue
                val cText = cObj.optString("text", "").trim()
                if (cText.isEmpty()) continue
                val cStartUs = cObj.optDouble("startMs", 0.0).toLong().coerceAtLeast(0L) * 1000L
                val cEndUs = cObj.optDouble("endMs", 0.0).toLong().coerceAtLeast(0L) * 1000L
                if (cEndUs <= cStartUs + 20_000L) continue

                val wordsList = mutableListOf<SubtitleWordSpec>()
                val wArr = cObj.optJSONArray("words")
                if (wArr != null) {
                    for (wIdx in 0 until wArr.length()) {
                        val wObj = wArr.optJSONObject(wIdx) ?: continue
                        val wt = wObj.optString("text", "").trim()
                        if (wt.isEmpty()) continue
                        val ws = wObj.optDouble("startMs", 0.0).toLong().coerceAtLeast(0L) * 1000L
                        val we = wObj.optDouble("endMs", 0.0).toLong().coerceAtLeast(0L) * 1000L
                        if (we > ws) {
                            wordsList.add(SubtitleWordSpec(wt, ws, we))
                        }
                    }
                }

                cues.add(
                    SubtitleCueSpec(
                        text = cText,
                        startUs = cStartUs,
                        endUs = cEndUs,
                        color = parseHexColor(cObj.optString("color", "#FFFFFF"), Color.WHITE),
                        activeColor = parseHexColor(cObj.optString("activeColor", "#FACC15"), Color.rgb(250, 204, 21)),
                        boxColor = parseHexColor(cObj.optString("boxColor", "#0F172A"), Color.rgb(15, 23, 42)),
                        fontSizePx = cObj.optDouble("fontSize", 54.0).toFloat().coerceIn(24f, 110f),
                        positionY = cObj.optString("positionY", "bottom").trim(),
                        preset = cObj.optString("preset", "shorts_bold").trim(),
                        words = wordsList
                    )
                )
            }
        }

        return SceneManifestSpec(
            sceneId = mObj.optString("sceneId", obj.optString("id", "scene")),
            templateId = mObj.optInt("templateId", 1),
            durationUs = durationUs,
            transition = transition,
            transitionDurationUs = transitionDurationUs,
            bgColor = bgColor,
            accentColor = accentColor,
            textColor = textColor,
            mutedColor = mutedColor,
            drawTextOverlay = drawTextOverlay,
            title = title,
            subtitle = subtitle,
            kicker = kicker,
            cues = cues
        )
    }

    /**
     * Legacy memory-safe per-scene static PNG overlay bitmap fallback.
     * Kept for backward compatibility when no dynamic animation manifest is provided.
     */
    private class TimedSceneBitmapOverlay(
        private val overlayFile: File,
        private val startUs: Long,
        private val endUs: Long
    ) : BitmapOverlay(), ManagedOverlay {

        @Volatile
        private var activeBitmap: Bitmap? = null

        @Volatile
        private var transparentStub: Bitmap? = null

        @Volatile
        private var recycledByOwner = false

        private val hiddenSettings: OverlaySettings = StaticOverlaySettings.Builder()
            .setAlphaScale(0f)
            .build()

        private val visibleSettings: OverlaySettings = StaticOverlaySettings.Builder()
            .setAlphaScale(1f)
            .setBackgroundFrameAnchor(0f, 0f)
            .setOverlayFrameAnchor(0f, 0f)
            .build()

        private fun getTransparentStub(): Bitmap {
            val existing = transparentStub
            if (existing != null && !existing.isRecycled) return existing
            val stub = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
            stub.eraseColor(Color.TRANSPARENT)
            transparentStub = stub
            return stub
        }

        private fun isWithinWindow(presentationTimeUs: Long): Boolean {
            if (endUs <= startUs) return true
            return presentationTimeUs in startUs..endUs
        }

        override fun getBitmap(presentationTimeUs: Long): Bitmap {
            if (recycledByOwner || !overlayFile.exists()) {
                return getTransparentStub()
            }
            if (!isWithinWindow(presentationTimeUs)) {
                if (presentationTimeUs > endUs && activeBitmap != null) {
                    recycleActiveBitmapOnly()
                }
                return getTransparentStub()
            }
            val current = activeBitmap
            if (current != null && !current.isRecycled) {
                return current
            }
            return try {
                val opts = BitmapFactory.Options().apply {
                    inPreferredConfig = Bitmap.Config.ARGB_8888
                    inMutable = false
                }
                val decoded = BitmapFactory.decodeFile(overlayFile.absolutePath, opts)
                if (decoded != null) {
                    activeBitmap = decoded
                    decoded
                } else {
                    getTransparentStub()
                }
            } catch (_: OutOfMemoryError) {
                recycleActiveBitmapOnly()
                System.gc()
                getTransparentStub()
            } catch (_: Exception) {
                getTransparentStub()
            }
        }

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            if (recycledByOwner || !overlayFile.exists()) return hiddenSettings
            return if (isWithinWindow(presentationTimeUs)) visibleSettings else hiddenSettings
        }

        fun recycleActiveBitmapOnly() {
            val bmp = activeBitmap
            activeBitmap = null
            safeRecycle(bmp)
        }

        override fun forceReleaseAll() {
            recycledByOwner = true
            recycleActiveBitmapOnly()
            val stub = transparentStub
            transparentStub = null
            safeRecycle(stub)
        }

        override fun release() {
            super.release()
            forceReleaseAll()
        }
    }

    private class StageSession(
        val sessionId: String,
        val stageDir: File,
        val files: ConcurrentHashMap<String, File> = ConcurrentHashMap(),
        val streams: ConcurrentHashMap<String, BufferedOutputStream> = ConcurrentHashMap()
    )

    private class ActiveExport(
        val sessionId: String,
        val transformer: Transformer,
        val call: PluginCall,
        val outputFile: File,
        val requestedFileName: String,
        val saveToGallery: Boolean,
        val keepPreviewCopy: Boolean,
        val targetWidth: Int,
        val targetHeight: Int,
        val targetFps: Int,
        val totalDurationMs: Long,
        val sceneCount: Int,
        val audioPathLog: String,
        val startedAtNano: Long,
        val stageDir: File?,
        val overlays: MutableList<ManagedOverlay>,
        val overlayPool: OverlayCanvasPool?,
        val tempFiles: MutableList<File>,
        val finished: AtomicBoolean = AtomicBoolean(false),
        val cancelled: AtomicBoolean = AtomicBoolean(false)
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioThread = HandlerThread("Media3ExportIO").apply { start() }
    private val ioHandler = Handler(ioThread.looper)

    @Volatile
    private var stageSession: StageSession? = null

    @Volatile
    private var activeExport: ActiveExport? = null

    private var progressRunnable: Runnable? = null

    override fun handleOnDestroy() {
        super.handleOnDestroy()
        stopProgressPolling()
        val running = activeExport
        if (running != null && !running.finished.get()) {
            running.cancelled.set(true)
            mainHandler.post {
                try {
                    running.transformer.cancel()
                } catch (_: Exception) {
                }
                cleanupExport(running, deleteStage = true)
            }
        }
        cleanupStageSession(stageSession)
        stageSession = null
        try {
            ioThread.quitSafely()
        } catch (_: Exception) {
        }
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val ctx = context
        val memInfo = ActivityManager.MemoryInfo()
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        am?.getMemoryInfo(memInfo)
        val totalRamMb = if (memInfo.totalMem > 0L) (memInfo.totalMem / (1024L * 1024L)).toInt() else 0
        val availRamMb = if (memInfo.availMem > 0L) (memInfo.availMem / (1024L * 1024L)).toInt() else 0

        val res = JSObject().apply {
            put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
            put("engine", "Media3Transformer")
            put("media3Version", "1.6.1")
            put("sdkInt", Build.VERSION.SDK_INT)
            put("model", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("totalRamMb", totalRamMb)
            put("availableRamMb", availRamMb)
            put("lowMemory", memInfo.lowMemory || (totalRamMb in 1..2560))
        }
        call.resolve(res)
    }

    @PluginMethod
    fun openMediaStage(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId") ?: "m3_${System.currentTimeMillis()}")
        val mediaId = sanitizeToken(call.getString("mediaId") ?: "m_${System.currentTimeMillis()}")
        val extension = sanitizeToken(call.getString("extension") ?: "bin").lowercase()

        ioHandler.post {
            try {
                val rootDir = File(context.cacheDir, "media3_stage")
                if (!rootDir.exists()) rootDir.mkdirs()

                var sess = stageSession
                if (sess == null || sess.sessionId != sessionId) {
                    cleanupOldDirs(rootDir, MAX_STAGED_AGE_MS)
                    cleanupStageSession(sess)
                    val sDir = File(rootDir, sessionId)
                    if (!sDir.exists()) sDir.mkdirs()
                    sess = StageSession(sessionId, sDir)
                    stageSession = sess
                }

                val outFile = File(sess.stageDir, "${mediaId}.$extension")
                sess.streams.remove(mediaId)?.let { old ->
                    try { old.close() } catch (_: Exception) {}
                }
                val stream = BufferedOutputStream(FileOutputStream(outFile), 64 * 1024)
                sess.files[mediaId] = outFile
                sess.streams[mediaId] = stream

                call.resolve(JSObject().apply {
                    put("mediaId", mediaId)
                    put("path", outFile.absolutePath)
                })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 staging başlatılamadı.")
            }
        }
    }

    /**
     * Single-IPC fast path for small/single-part scene images (JPEG/PNG) to avoid
     * hundreds of serial open/writeChunk/finish bridge roundtrips on long timelines.
     */
    @PluginMethod
    fun writeSingleMediaFile(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId") ?: "m3_${System.currentTimeMillis()}")
        val mediaId = sanitizeToken(call.getString("mediaId") ?: "m_${System.currentTimeMillis()}")
        val extension = sanitizeToken(call.getString("extension") ?: "jpg").lowercase()
        val base64 = call.getString("data").orEmpty()

        ioHandler.post {
            try {
                val rootDir = File(context.cacheDir, "media3_stage")
                if (!rootDir.exists()) rootDir.mkdirs()

                var sess = stageSession
                if (sess == null || sess.sessionId != sessionId) {
                    cleanupOldDirs(rootDir, MAX_STAGED_AGE_MS)
                    cleanupStageSession(sess)
                    val sDir = File(rootDir, sessionId)
                    if (!sDir.exists()) sDir.mkdirs()
                    sess = StageSession(sessionId, sDir)
                    stageSession = sess
                }

                val outFile = File(sess.stageDir, "${mediaId}.$extension")
                sess.streams.remove(mediaId)?.let { old ->
                    try { old.close() } catch (_: Exception) {}
                }
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                BufferedOutputStream(FileOutputStream(outFile), 64 * 1024).use { out ->
                    out.write(bytes)
                    out.flush()
                }
                sess.files[mediaId] = outFile

                call.resolve(JSObject().apply {
                    put("mediaId", mediaId)
                    put("path", outFile.absolutePath)
                    put("uri", Uri.fromFile(outFile).toString())
                    put("sizeBytes", outFile.length())
                })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 tek dosya yazılamadı.")
            }
        }
    }

    @PluginMethod
    fun writeMediaChunk(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId").orEmpty())
        val mediaId = sanitizeToken(call.getString("mediaId").orEmpty())
        val base64 = call.getString("data").orEmpty()

        ioHandler.post {
            val sess = stageSession
            if (sess == null || sess.sessionId != sessionId) {
                call.reject("Media3 staging oturumu bulunamadı.")
                return@post
            }
            val stream = sess.streams[mediaId]
            if (stream == null) {
                call.reject("Media3 dosya akışı bulunamadı: $mediaId")
                return@post
            }
            try {
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                stream.write(bytes)
                call.resolve(JSObject().apply { put("bytesWritten", bytes.size) })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 chunk yazılamadı.")
            }
        }
    }

    @PluginMethod
    fun finishMediaStage(call: PluginCall) {
        val sessionId = sanitizeToken(call.getString("sessionId").orEmpty())
        val mediaId = sanitizeToken(call.getString("mediaId").orEmpty())

        ioHandler.post {
            val sess = stageSession
            if (sess == null || sess.sessionId != sessionId) {
                call.reject("Media3 staging oturumu bulunamadı.")
                return@post
            }
            val stream = sess.streams.remove(mediaId)
            val file = sess.files[mediaId]
            try {
                stream?.flush()
                stream?.close()
                if (file == null || !file.exists()) {
                    call.reject("Media3 staged dosya bulunamadı: $mediaId")
                    return@post
                }
                call.resolve(JSObject().apply {
                    put("mediaId", mediaId)
                    put("path", file.absolutePath)
                    put("uri", Uri.fromFile(file).toString())
                    put("sizeBytes", file.length())
                })
            } catch (e: Exception) {
                call.reject(e.localizedMessage ?: "Media3 staging kapatılamadı.")
            }
        }
    }

    @PluginMethod
    fun exportWithMedia3(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            call.reject("Media3 Transformer için Android 6.0+ gereklidir.")
            return
        }

        val sessionId = sanitizeToken(call.getString("sessionId") ?: UUID.randomUUID().toString().take(12))
        val targetWidth = ensureEvenDimension(call.getInt("width") ?: 1280, 1280)
        val targetHeight = ensureEvenDimension(call.getInt("height") ?: 720, 720)
        val targetFps = (call.getInt("fps") ?: 24).coerceIn(15, 60)
        val targetBitrate = (call.getInt("bitrate") ?: defaultBitrateFor(targetWidth, targetHeight, targetFps))
            .coerceIn(1_000_000, 20_000_000)
        val totalDurationMs = (call.getDouble("totalDurationMs") ?: 0.0).toLong().coerceAtLeast(200L)
        val fileName = normalizeFileName(call.getString("fileName"))
        val saveToGallery = call.getBoolean("saveToGallery") ?: true
        val keepPreviewCopy = call.getBoolean("keepPreviewCopy") ?: true
        val videoItemsJson = call.getArray("videoItems")
        val audioTracksJson = call.getArray("audioTracks")

        if (videoItemsJson == null || videoItemsJson.length() == 0) {
            call.reject("Media3 export için en az bir sahne gereklidir.")
            return
        }

        // Flush any open stage streams first on IO thread, then start Transformer on main looper
        ioHandler.post {
            val activeStage = stageSession
            activeStage?.streams?.values?.forEach { st ->
                try { st.flush(); st.close() } catch (_: Exception) {}
            }
            activeStage?.streams?.clear()

            mainHandler.post {
                if (activeExport != null) {
                    call.reject("Başka bir Media3 export işlemi devam ediyor.")
                    return@post
                }

                val overlaysToTrack = mutableListOf<ManagedOverlay>()
                val overlayPool = OverlayCanvasPool(targetWidth, targetHeight)
                val tempSilentFiles = mutableListOf<File>()
                val outDir = File(context.cacheDir, "media3_out")
                if (!outDir.exists()) outDir.mkdirs()
                val tempOutFile = File(outDir, "media3_${sessionId}.mp4")
                if (tempOutFile.exists()) tempOutFile.delete()

                try {
                    val videoEditedItems = mutableListOf<EditedMediaItem>()
                    var primaryAudioPathLog = "none"
                    val hasAnyVideoTrackAudio = (0 until videoItemsJson.length()).any { idx ->
                        val obj = videoItemsJson.optJSONObject(idx) ?: return@any false
                        val kind = obj.optString("kind", "image")
                        kind == "video" && obj.optBoolean("hasAudio", false) && !obj.optBoolean("muteVideoAudio", true)
                    }

                    val presentationEffect: Effect = Presentation.createForWidthAndHeight(
                        targetWidth,
                        targetHeight,
                        Presentation.LAYOUT_SCALE_TO_FIT
                    )

                    for (i in 0 until videoItemsJson.length()) {
                        val obj = videoItemsJson.optJSONObject(i) ?: continue
                        val kind = obj.optString("kind", "image").lowercase()
                        val rawUri = obj.optString("uri", "").trim()
                        if (rawUri.isEmpty()) {
                            throw IllegalArgumentException("Sahne #$i için geçerli URI bulunamadı.")
                        }
                        val itemUri = parseLocalUri(rawUri)
                        val durationMs = obj.optDouble("durationMs", 1000.0).toLong().coerceAtLeast(100L)
                        val trimStartMs = obj.optDouble("trimStartMs", 0.0).toLong().coerceAtLeast(0L)
                        val trimEndMs = obj.optDouble("trimEndMs", -1.0).toLong()

                        val mediaItemBuilder = MediaItem.Builder().setUri(itemUri)
                        if (kind == "image") {
                            mediaItemBuilder.setImageDurationMs(durationMs)
                        } else {
                            val clipBuilder = MediaItem.ClippingConfiguration.Builder()
                                .setStartPositionMs(trimStartMs)
                            if (trimEndMs > trimStartMs) {
                                clipBuilder.setEndPositionMs(trimEndMs)
                            }
                            mediaItemBuilder.setClippingConfiguration(clipBuilder.build())
                        }
                        val mediaItem = mediaItemBuilder.build()

                        val videoEffects = mutableListOf<Effect>(presentationEffect)
                        val manifestSpec = parseSceneManifest(obj, durationMs)
                        if (manifestSpec != null && manifestSpec.hasAnyDynamicEffect()) {
                            val overlay = DynamicSceneCanvasOverlay(
                                manifest = manifestSpec,
                                pool = overlayPool
                            )
                            overlaysToTrack.add(overlay)
                            videoEffects.add(OverlayEffect(ImmutableList.of<TextureOverlay>(overlay)))
                        } else {
                            val overlayPngRaw = obj.optString("overlayPngPath", "").trim()
                            val overlayFile = fileFromUriOrPath(overlayPngRaw)
                            if (overlayFile != null && overlayFile.exists() && overlayFile.length() > 0L) {
                                val ovStartMs = obj.optDouble("overlayStartMs", 0.0).toLong().coerceAtLeast(0L)
                                val ovEndMs = obj.optDouble("overlayEndMs", durationMs.toDouble()).toLong()
                                    .coerceAtLeast(ovStartMs + 100L)
                                val overlay = TimedSceneBitmapOverlay(
                                    overlayFile = overlayFile,
                                    startUs = ovStartMs * 1000L,
                                    endUs = ovEndMs * 1000L
                                )
                                overlaysToTrack.add(overlay)
                                videoEffects.add(OverlayEffect(ImmutableList.of<TextureOverlay>(overlay)))
                            }
                        }

                        val editedBuilder = EditedMediaItem.Builder(mediaItem)
                            .setEffects(Effects(emptyList(), videoEffects))
                            .setRemoveAudio(kind == "image" || !hasAnyVideoTrackAudio)
                        if (kind == "image") {
                            editedBuilder.setFrameRate(targetFps)
                        }
                        videoEditedItems.add(editedBuilder.build())
                    }

                    if (videoEditedItems.isEmpty()) {
                        throw IllegalArgumentException("Media3 video sekansı boş.")
                    }

                    val sequences = mutableListOf(
                        EditedMediaItemSequence.Builder(videoEditedItems).build()
                    )

                    // Separate audio sequence (e.g. Konuşmasesi.mp3) muxed in one GPU/hardware pass
                    if (audioTracksJson != null && audioTracksJson.length() > 0) {
                        val audioEditedItems = mutableListOf<EditedMediaItem>()
                        var audioCursorMs = 0L
                        var gapCounter = 0

                        // Pick non-overlapping sequential primary tracks sorted by timelineStartMs
                        val sortedAudio = (0 until audioTracksJson.length())
                            .mapNotNull { idx -> audioTracksJson.optJSONObject(idx) }
                            .sortedBy { it.optDouble("timelineStartMs", 0.0) }

                        for (aObj in sortedAudio) {
                            val rawAudioUri = aObj.optString("uri", "").trim()
                            if (rawAudioUri.isEmpty()) continue
                            val aUri = parseLocalUri(rawAudioUri)
                            val tlStartMs = aObj.optDouble("timelineStartMs", 0.0).toLong().coerceAtLeast(0L)
                            val srcStartMs = aObj.optDouble("sourceStartMs", 0.0).toLong().coerceAtLeast(0L)
                            val aDurMs = aObj.optDouble("durationMs", totalDurationMs.toDouble()).toLong().coerceAtLeast(100L)

                            if (primaryAudioPathLog == "none") {
                                primaryAudioPathLog = rawAudioUri
                            }

                            // Skip overlapping secondary audio tracks in single-track sequence;
                            // complex multi-track SFX/music mixing falls back automatically if requested.
                            if (tlStartMs + 50L < audioCursorMs) {
                                continue
                            }

                            val gapMs = (tlStartMs - audioCursorMs).coerceAtLeast(0L)
                            if (gapMs > 0L) {
                                val gapFile = writeSilentWavFile(
                                    File(outDir, "media3_${sessionId}_gap_${gapCounter++}.wav"),
                                    gapMs
                                )
                                tempSilentFiles.add(gapFile)
                                val gapItem = MediaItem.Builder()
                                    .setUri(Uri.fromFile(gapFile))
                                    .build()
                                val editedGap = EditedMediaItem.Builder(gapItem)
                                    .setRemoveVideo(true)
                                    .build()
                                audioEditedItems.add(editedGap)
                                audioCursorMs += gapMs
                            }

                            val remainingTimelineMs = (totalDurationMs - audioCursorMs).coerceAtLeast(0L)
                            if (remainingTimelineMs <= 0L) break
                            val clampedDurMs = minOf(aDurMs, remainingTimelineMs)

                            val aItem = MediaItem.Builder()
                                .setUri(aUri)
                                .setClippingConfiguration(
                                    MediaItem.ClippingConfiguration.Builder()
                                        .setStartPositionMs(srcStartMs)
                                        .setEndPositionMs(srcStartMs + clampedDurMs)
                                        .build()
                                )
                                .build()

                            val editedAudio = EditedMediaItem.Builder(aItem)
                                .setRemoveVideo(true)
                                .build()
                            audioEditedItems.add(editedAudio)
                            audioCursorMs += clampedDurMs
                        }

                        if (audioEditedItems.isNotEmpty()) {
                            sequences.add(EditedMediaItemSequence.Builder(audioEditedItems).build())
                        }
                    }

                    val composition = Composition.Builder(sequences).build()

                    val encoderSettings = VideoEncoderSettings.Builder()
                        .setBitrate(targetBitrate)
                        .build()
                    val encoderFactory = DefaultEncoderFactory.Builder(context)
                        .setRequestedVideoEncoderSettings(encoderSettings)
                        .setEnableFallback(true)
                        .build()

                    val startLog = "[Media3Export] BAŞLADI | engine: \"Media3Transformer\", ${targetWidth}x${targetHeight} @ ${targetFps}fps, bitrate=${targetBitrate}, sceneCount=${videoEditedItems.size}, audioPath=$primaryAudioPathLog"
                    Log.i(TAG, startLog)
                    CrashLogManager.addBreadcrumb(TAG, startLog)
                    CrashLogManager.setExportContext(
                        "Media3Transformer",
                        "${targetWidth}x${targetHeight} @${targetFps}fps",
                        "GPU ile dışa aktarılıyor..."
                    )

                    lateinit var sessionRecord: ActiveExport

                    val transformer = Transformer.Builder(context)
                        .setVideoMimeType(MimeTypes.VIDEO_H264)
                        .setAudioMimeType(MimeTypes.AUDIO_AAC)
                        .setEncoderFactory(encoderFactory)
                        .addListener(object : Transformer.Listener {
                            override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                                handleExportCompleted(sessionRecord, exportResult)
                            }

                            override fun onError(
                                composition: Composition,
                                exportResult: ExportResult,
                                exportException: ExportException
                            ) {
                                handleExportError(sessionRecord, exportException)
                            }
                        })
                        .build()

                    sessionRecord = ActiveExport(
                        sessionId = sessionId,
                        transformer = transformer,
                        call = call,
                        outputFile = tempOutFile,
                        requestedFileName = fileName,
                        saveToGallery = saveToGallery,
                        keepPreviewCopy = keepPreviewCopy,
                        targetWidth = targetWidth,
                        targetHeight = targetHeight,
                        targetFps = targetFps,
                        totalDurationMs = totalDurationMs,
                        sceneCount = videoEditedItems.size,
                        audioPathLog = primaryAudioPathLog,
                        startedAtNano = System.nanoTime(),
                        stageDir = activeStage?.stageDir,
                        overlays = overlaysToTrack,
                        overlayPool = overlayPool,
                        tempFiles = tempSilentFiles
                    )
                    activeExport = sessionRecord

                    startProgressPolling(sessionRecord)
                    transformer.start(composition, tempOutFile.absolutePath)
                } catch (e: Exception) {
                    stopProgressPolling()
                    overlaysToTrack.forEach { it.forceReleaseAll() }
                    overlayPool.releaseAll()
                    tempSilentFiles.forEach { deleteRecursivelyQuietly(it) }
                    deleteRecursivelyQuietly(tempOutFile)
                    val errMsg = e.localizedMessage ?: "Media3 Transformer başlatılamadı."
                    Log.w(TAG, "[Media3Export] Başlatma hatası: $errMsg")
                    CrashLogManager.addBreadcrumb(TAG, "Başlatma hatası: $errMsg")
                    call.reject(errMsg)
                }
            }
        }
    }

    @PluginMethod
    fun cancelMedia3Export(call: PluginCall) {
        mainHandler.post {
            val running = activeExport
            if (running != null && !running.finished.get()) {
                running.cancelled.set(true)
                running.finished.set(true)
                stopProgressPolling()
                try {
                    running.transformer.cancel()
                } catch (_: Exception) {
                }
                cleanupExport(running, deleteStage = true)
                activeExport = null
                running.call.reject("Dışa aktarma iptal edildi.")
            }
            call.resolve(JSObject().apply { put("cancelled", true) })
        }
    }

    private fun startProgressPolling(export: ActiveExport) {
        stopProgressPolling()
        val holder = ProgressHolder()
        val runnable = object : Runnable {
            override fun run() {
                if (export.finished.get() || export.cancelled.get()) return
                try {
                    val state = export.transformer.getProgress(holder)
                    val pct = when (state) {
                        Transformer.PROGRESS_STATE_AVAILABLE -> holder.progress.coerceIn(0, 99)
                        Transformer.PROGRESS_STATE_WAITING_FOR_AVAILABILITY -> 1
                        else -> 0
                    }
                    val elapsedMs = ((System.nanoTime() - export.startedAtNano) / 1_000_000L).coerceAtLeast(0L)
                    val etaMs = if (pct in 5..99 && elapsedMs > 500L) {
                        Math.round(elapsedMs.toDouble() * (100.0 - pct) / pct.toDouble())
                    } else {
                        -1L
                    }
                    val payload = JSObject().apply {
                        put("sessionId", export.sessionId)
                        put("progress", pct)
                        put("elapsedMs", elapsedMs)
                        put("etaMs", etaMs)
                        put("state", state)
                    }
                    notifyListeners("media3Progress", payload)
                } catch (_: Exception) {
                }
                if (!export.finished.get() && !export.cancelled.get()) {
                    mainHandler.postDelayed(this, PROGRESS_POLL_INTERVAL_MS)
                }
            }
        }
        progressRunnable = runnable
        mainHandler.postDelayed(runnable, PROGRESS_POLL_INTERVAL_MS)
    }

    private fun stopProgressPolling() {
        val r = progressRunnable
        progressRunnable = null
        if (r != null) {
            mainHandler.removeCallbacks(r)
        }
    }

    private fun handleExportCompleted(export: ActiveExport, exportResult: ExportResult) {
        if (!export.finished.compareAndSet(false, true)) return
        stopProgressPolling()

        // Release GPU overlay bitmaps immediately before final file copy
        export.overlays.forEach { it.forceReleaseAll() }
        export.overlayPool?.releaseAll()

        ioHandler.post {
            var previewCopyFile: File? = null
            try {
                val outFile = export.outputFile
                val sizeBytes = if (outFile.exists()) outFile.length() else 0L
                if (sizeBytes < MIN_VALID_BYTES) {
                    throw IllegalStateException("Media3 çıktı dosyası boş veya geçersiz ($sizeBytes B).")
                }

                var previewUri: String? = null
                if (export.keepPreviewCopy) {
                    val previewDir = File(context.cacheDir, "clean_preview")
                    if (!previewDir.exists()) previewDir.mkdirs()
                    cleanupOldFiles(previewDir, MAX_STAGED_AGE_MS)
                    previewCopyFile = File(previewDir, export.requestedFileName)
                    copyFileStreaming(outFile, previewCopyFile)
                    previewUri = Uri.fromFile(previewCopyFile).toString()
                }

                var savedNativeUri: String? = null
                var savedLocation: String? = null
                if (export.saveToGallery) {
                    val saved = saveVideoToGalleryStreaming(outFile, export.requestedFileName)
                    savedNativeUri = saved.first
                    savedLocation = saved.second
                }

                val elapsedMs = ((System.nanoTime() - export.startedAtNano) / 1_000_000L).coerceAtLeast(1L)
                val outDurationMs = if (exportResult.durationMs != C.TIME_UNSET && exportResult.durationMs > 0L) {
                    exportResult.durationMs
                } else {
                    export.totalDurationMs
                }
                val speedX = (outDurationMs.toDouble() / elapsedMs.toDouble())
                val speedFormatted = ((speedX * 100.0).roundToInt() / 100.0)
                val doneLog = "[Media3Export] TAMAMLANDI | elapsedMs=$elapsedMs, outputSizeBytes=$sizeBytes, effectiveSpeedX=${speedFormatted}x, durationMs=$outDurationMs, encoder=${exportResult.videoEncoderName ?: "hw"}"
                Log.i(TAG, doneLog)
                CrashLogManager.addBreadcrumb(TAG, doneLog)

                val res = JSObject().apply {
                    put("engine", "Media3Transformer")
                    put("nativeUri", savedNativeUri ?: previewUri)
                    put("previewUri", previewUri)
                    put("savedLocation", savedLocation ?: RELATIVE_MOVIES_DIR)
                    put("savedToGallery", export.saveToGallery && savedNativeUri != null)
                    put("fileName", export.requestedFileName)
                    put("fileSizeBytes", sizeBytes)
                    put("durationSec", outDurationMs.toDouble() / 1000.0)
                    put("outputWidth", export.targetWidth)
                    put("outputHeight", export.targetHeight)
                    put("actualFps", export.targetFps)
                    put("videoEncoderName", exportResult.videoEncoderName ?: "Media3Hardware")
                    put("audioIncluded", export.audioPathLog != "none")
                    put("elapsedRealMs", elapsedMs)
                    put("effectiveSpeedX", speedFormatted)
                }
                export.call.resolve(res)
            } catch (e: Exception) {
                deleteRecursivelyQuietly(previewCopyFile)
                export.call.reject(e.localizedMessage ?: "Media3 çıktısı kaydedilemedi.")
            } finally {
                cleanupExport(export, deleteStage = true)
                if (activeExport === export) {
                    activeExport = null
                }
            }
        }
    }

    private fun handleExportError(export: ActiveExport, exportException: ExportException) {
        if (!export.finished.compareAndSet(false, true)) return
        stopProgressPolling()
        val msg = "Media3 hatası (${exportException.errorCodeName}): ${exportException.localizedMessage ?: exportException.message ?: "bilinmeyen"}"
        Log.w(TAG, "[Media3Export] $msg")
        CrashLogManager.addBreadcrumb(TAG, msg)
        cleanupExport(export, deleteStage = true)
        if (activeExport === export) {
            activeExport = null
        }
        export.call.reject(msg, exportException.errorCodeName, exportException)
    }

    private fun cleanupExport(export: ActiveExport, deleteStage: Boolean) {
        export.overlays.forEach { it.forceReleaseAll() }
        export.overlays.clear()
        export.overlayPool?.releaseAll()
        export.tempFiles.forEach { deleteRecursivelyQuietly(it) }
        export.tempFiles.clear()
        deleteRecursivelyQuietly(export.outputFile)
        if (deleteStage) {
            val sess = stageSession
            if (sess != null && sess.stageDir == export.stageDir) {
                cleanupStageSession(sess)
                stageSession = null
            } else {
                deleteRecursivelyQuietly(export.stageDir)
            }
        }
    }

    private fun cleanupStageSession(sess: StageSession?) {
        if (sess == null) return
        sess.streams.values.forEach { st ->
            try { st.close() } catch (_: Exception) {}
        }
        sess.streams.clear()
        sess.files.clear()
        deleteRecursivelyQuietly(sess.stageDir)
    }

    private fun cleanupOldDirs(parent: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        parent.listFiles()?.forEach { child ->
            if (child.lastModified() < cutoff) {
                deleteRecursivelyQuietly(child)
            }
        }
    }

    private fun cleanupOldFiles(dir: File, maxAgeMs: Long) {
        val cutoff = System.currentTimeMillis() - maxAgeMs
        dir.listFiles()?.forEach { child ->
            if (child.isFile && child.lastModified() < cutoff) {
                try { child.delete() } catch (_: Exception) {}
            }
        }
    }

    private fun defaultBitrateFor(width: Int, height: Int, fps: Int): Int {
        val pixels = max(1, width) * max(1, height)
        val base = when {
            pixels >= 1920 * 1080 -> 8_000_000
            pixels >= 1280 * 720 -> 4_500_000
            else -> 2_500_000
        }
        return if (fps >= 50) (base * 1.4).roundToInt() else if (fps >= 30) (base * 1.15).roundToInt() else base
    }

    private fun copyFileStreaming(src: File, dst: File) {
        BufferedInputStream(FileInputStream(src), 64 * 1024).use { input ->
            BufferedOutputStream(FileOutputStream(dst), 64 * 1024).use { output ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    output.write(buf, 0, read)
                }
                output.flush()
            }
        }
    }

    private fun saveVideoToGalleryStreaming(src: File, displayName: String): Pair<String?, String> {
        val resolver = context.contentResolver
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, RELATIVE_MOVIES_DIR)
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore kayıt URI oluşturulamadı.")
            try {
                resolver.openOutputStream(uri)?.use { os ->
                    BufferedInputStream(FileInputStream(src), 64 * 1024).use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            os.write(buf, 0, read)
                        }
                        os.flush()
                    }
                } ?: throw IllegalStateException("MediaStore çıkış akışı açılamadı.")

                val doneValues = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, doneValues, null, null)
                return Pair(uri.toString(), RELATIVE_MOVIES_DIR)
            } catch (e: Exception) {
                try { resolver.delete(uri, null, null) } catch (_: Exception) {}
                throw e
            }
        } else {
            @Suppress("DEPRECATION")
            val moviesRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
            val appDir = File(moviesRoot, "Wero Studio")
            if (!appDir.exists()) appDir.mkdirs()
            val target = File(appDir, displayName)
            copyFileStreaming(src, target)
            return Pair(Uri.fromFile(target).toString(), target.absolutePath)
        }
    }
}
