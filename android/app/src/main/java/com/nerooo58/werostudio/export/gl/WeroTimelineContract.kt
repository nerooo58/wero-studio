package com.nerooo58.werostudio.export.gl

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToLong

/**
 * Deterministic timeline contract parsed on Android Native from JS timelineContract JSON.
 * Keeps identical microsecond timing, easing, keyframe math, and pre-laid-out word boxes
 * so JS preview and Media3 GPU GlShaderProgram output match frame-for-frame.
 */
data class GlTransform(
    val x: Float = 0f,
    val y: Float = 0f,
    val scale: Float = 1f,
    val rotationDeg: Float = 0f,
    val alpha: Float = 1f
)

data class GlKeyframe(
    val timeUs: Long,
    val easing: String,
    val transform: GlTransform
)

data class GlTransitionSpec(
    val type: String = "none",
    val direction: String = "left",
    val durationUs: Long = 0L,
    val easing: String = "easeOutCubic"
)

data class GlWordBox(
    val text: String,
    val x: Int,
    val y: Int,
    val width: Int,
    val height: Int,
    val lineIndex: Int,
    val startUs: Long,
    val endUs: Long,
    val normalColor: String,
    val highlightColor: String,
    val boxColor: String?,
    val strokeColor: String?,
    val fontSizePx: Int,
    val highlightMode: String
)

data class GlSubtitleLayerSpec(
    val id: String,
    val segmentId: String,
    val startUs: Long,
    val endUs: Long,
    val preset: String,
    val fontSizePx: Int,
    val words: List<GlWordBox>,
    val keyframes: List<GlKeyframe>
)

data class GlTemplateLayerSpec(
    val id: String,
    val sceneId: String,
    val templateId: Int,
    val templateKind: String,
    val route: String,
    val startUs: Long,
    val endUs: Long,
    val needsAlpha: Boolean,
    val titleBoxes: List<GlWordBox>,
    val subtitleBoxes: List<GlWordBox>,
    val accentColor: String,
    val backgroundColor: String,
    val keyframes: List<GlKeyframe>,
    val transitionIn: GlTransitionSpec,
    val transitionOut: GlTransitionSpec
)

data class GlClipSpec(
    val id: String,
    val sceneId: String,
    val kind: String,
    val startUs: Long,
    val endUs: Long,
    val durationUs: Long,
    val transitionIn: GlTransitionSpec,
    val transitionOut: GlTransitionSpec
)

data class WeroTimelineContractSpec(
    val contractVersion: Int,
    val fps: Int,
    val width: Int,
    val height: Int,
    val durationUs: Long,
    val maxConcurrentDecoders: Int,
    val textureAtlasBudgetBytes: Long,
    val glShaderEngineEnabled: Boolean,
    val clips: List<GlClipSpec>,
    val layers: List<GlTemplateLayerSpec>,
    val subtitles: List<GlSubtitleLayerSpec>,
    val recommendedEngineRoute: String
) {
    companion object {
        const val MIN_ATLAS_BUDGET_BYTES = 64L * 1024L * 1024L
        const val DEFAULT_ATLAS_BUDGET_BYTES = 80L * 1024L * 1024L
        const val MAX_ATLAS_BUDGET_BYTES = 96L * 1024L * 1024L
        const val MAX_CONCURRENT_DECODERS = 2

        fun clampAtlasBudget(raw: Long): Long {
            return raw.coerceIn(MIN_ATLAS_BUDGET_BYTES, MAX_ATLAS_BUDGET_BYTES)
        }

        fun frameIndexToPresentationTimeUs(frameIndex: Long, fps: Int): Long {
            val safeFps = max(1, fps)
            val safeFrame = max(0L, frameIndex)
            return ((safeFrame * 1_000_000.0) / safeFps.toDouble()).roundToLong()
        }

        fun evaluateEasing(rawT: Float, easing: String): Float {
            val x = rawT.coerceIn(0f, 1f)
            return when (easing) {
                "linear" -> x
                "easeInCubic" -> x * x * x
                "easeOutCubic" -> {
                    val inv = 1f - x
                    1f - inv * inv * inv
                }
                "easeInOutCubic" -> {
                    if (x < 0.5f) {
                        4f * x * x * x
                    } else {
                        1f - ((-2f * x + 2f).toDouble().pow(3.0) / 2.0).toFloat()
                    }
                }
                "spring" -> {
                    val c1 = 1.70158
                    val c3 = c1 + 1.0
                    val xm = (x - 1f).toDouble()
                    (1.0 + c3 * xm.pow(3.0) + c1 * xm.pow(2.0)).toFloat()
                }
                else -> x
            }
        }

        fun evaluateTransform(keyframes: List<GlKeyframe>, localTimeUs: Long): GlTransform {
            if (keyframes.isEmpty()) return GlTransform()
            val tUs = max(0L, localTimeUs)
            if (keyframes.size == 1 || tUs <= keyframes.first().timeUs) {
                return keyframes.first().transform
            }
            val last = keyframes.last()
            if (tUs >= last.timeUs) {
                return last.transform
            }
            for (i in 0 until keyframes.size - 1) {
                val a = keyframes[i]
                val b = keyframes[i + 1]
                if (tUs in a.timeUs..b.timeUs) {
                    val span = max(1L, b.timeUs - a.timeUs)
                    val eased = evaluateEasing((tUs - a.timeUs).toFloat() / span.toFloat(), b.easing)
                    return GlTransform(
                        x = lerp(a.transform.x, b.transform.x, eased),
                        y = lerp(a.transform.y, b.transform.y, eased),
                        scale = max(0.05f, lerp(a.transform.scale, b.transform.scale, eased)),
                        rotationDeg = lerp(a.transform.rotationDeg, b.transform.rotationDeg, eased),
                        alpha = lerp(a.transform.alpha, b.transform.alpha, eased).coerceIn(0f, 1f)
                    )
                }
            }
            return last.transform
        }

        private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

        fun parse(json: JSONObject?): WeroTimelineContractSpec? {
            if (json == null) return null
            val fps = json.optInt("fps", 30).coerceIn(15, 60)
            val width = json.optInt("width", 1920).coerceAtLeast(320)
            val height = json.optInt("height", 1080).coerceAtLeast(320)
            val durationUs = json.optLong("durationUs", 0L).coerceAtLeast(0L)
            val budgetBytes = clampAtlasBudget(
                json.optLong("textureAtlasBudgetBytes", DEFAULT_ATLAS_BUDGET_BYTES)
            )
            val maxDecoders = json.optInt("maxConcurrentDecoders", MAX_CONCURRENT_DECODERS)
                .coerceIn(1, MAX_CONCURRENT_DECODERS)
            val glEnabled = json.optBoolean("glShaderEngineEnabled", true)
            val clips = parseClips(json.optJSONArray("clips"))
            val layers = parseLayers(json.optJSONArray("layers"))
            val subtitles = parseSubtitles(json.optJSONArray("subtitles"))
            val parityObj = json.optJSONObject("parity")
            val recommended = parityObj?.optString("recommendedEngineRoute", "gl_shader")
                ?.takeIf { it.isNotBlank() }
                ?: if (glEnabled) "gl_shader" else "legacy_bitmap_fallback"

            return WeroTimelineContractSpec(
                contractVersion = json.optInt("contractVersion", 1),
                fps = fps,
                width = width,
                height = height,
                durationUs = durationUs,
                maxConcurrentDecoders = maxDecoders,
                textureAtlasBudgetBytes = budgetBytes,
                glShaderEngineEnabled = glEnabled,
                clips = clips,
                layers = layers,
                subtitles = subtitles,
                recommendedEngineRoute = recommended
            )
        }

        private fun parseTransition(obj: JSONObject?): GlTransitionSpec {
            if (obj == null) return GlTransitionSpec()
            return GlTransitionSpec(
                type = obj.optString("type", "none").trim().ifEmpty { "none" },
                direction = obj.optString("direction", "left").trim().ifEmpty { "left" },
                durationUs = obj.optLong("durationUs", 0L).coerceAtLeast(0L),
                easing = obj.optString("easing", "easeOutCubic").trim().ifEmpty { "easeOutCubic" }
            )
        }

        private fun parseKeyframes(arr: JSONArray?): List<GlKeyframe> {
            if (arr == null || arr.length() == 0) return emptyList()
            val list = ArrayList<GlKeyframe>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val tObj = obj.optJSONObject("transform")
                list.add(
                    GlKeyframe(
                        timeUs = obj.optLong("timeUs", 0L).coerceAtLeast(0L),
                        easing = obj.optString("easing", "linear").trim().ifEmpty { "linear" },
                        transform = GlTransform(
                            x = tObj?.optDouble("x", 0.0)?.toFloat() ?: 0f,
                            y = tObj?.optDouble("y", 0.0)?.toFloat() ?: 0f,
                            scale = tObj?.optDouble("scale", 1.0)?.toFloat()?.coerceIn(0.05f, 4f) ?: 1f,
                            rotationDeg = tObj?.optDouble("rotationDeg", 0.0)?.toFloat() ?: 0f,
                            alpha = tObj?.optDouble("alpha", 1.0)?.toFloat()?.coerceIn(0f, 1f) ?: 1f
                        )
                    )
                )
            }
            return list.sortedBy { it.timeUs }
        }

        private fun parseWordBoxes(arr: JSONArray?): List<GlWordBox> {
            if (arr == null || arr.length() == 0) return emptyList()
            val list = ArrayList<GlWordBox>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val text = obj.optString("text", "").trim()
                if (text.isEmpty()) continue
                val startUs = obj.optLong("startUs", 0L).coerceAtLeast(0L)
                val endUs = max(startUs + 1L, obj.optLong("endUs", startUs + 1000L))
                list.add(
                    GlWordBox(
                        text = text,
                        x = obj.optInt("x", 0),
                        y = obj.optInt("y", 0),
                        width = max(4, obj.optInt("width", 16)),
                        height = max(8, obj.optInt("height", 24)),
                        lineIndex = max(0, obj.optInt("lineIndex", 0)),
                        startUs = startUs,
                        endUs = endUs,
                        normalColor = obj.optString("normalColor", "#FFFFFF"),
                        highlightColor = obj.optString("highlightColor", "#FACC15"),
                        boxColor = if (obj.has("boxColor") && !obj.isNull("boxColor")) obj.optString("boxColor") else null,
                        strokeColor = if (obj.has("strokeColor") && !obj.isNull("strokeColor")) obj.optString("strokeColor") else null,
                        fontSizePx = max(12, obj.optInt("fontSizePx", 32)),
                        highlightMode = obj.optString("highlightMode", "none").trim().ifEmpty { "none" }
                    )
                )
            }
            return list
        }

        private fun parseClips(arr: JSONArray?): List<GlClipSpec> {
            if (arr == null || arr.length() == 0) return emptyList()
            val list = ArrayList<GlClipSpec>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val startUs = obj.optLong("startUs", 0L).coerceAtLeast(0L)
                val endUs = max(startUs + 1L, obj.optLong("endUs", startUs + 100_000L))
                list.add(
                    GlClipSpec(
                        id = obj.optString("id", "clip_$i"),
                        sceneId = obj.optString("sceneId", "scene_$i"),
                        kind = obj.optString("kind", "video"),
                        startUs = startUs,
                        endUs = endUs,
                        durationUs = min(endUs - startUs, max(1L, obj.optLong("durationUs", endUs - startUs))),
                        transitionIn = parseTransition(obj.optJSONObject("transitionIn")),
                        transitionOut = parseTransition(obj.optJSONObject("transitionOut"))
                    )
                )
            }
            return list
        }

        private fun parseLayers(arr: JSONArray?): List<GlTemplateLayerSpec> {
            if (arr == null || arr.length() == 0) return emptyList()
            val list = ArrayList<GlTemplateLayerSpec>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val startUs = obj.optLong("startUs", 0L).coerceAtLeast(0L)
                val endUs = max(startUs + 1L, obj.optLong("endUs", startUs + 100_000L))
                list.add(
                    GlTemplateLayerSpec(
                        id = obj.optString("id", "layer_$i"),
                        sceneId = obj.optString("sceneId", "scene_$i"),
                        templateId = obj.optInt("templateId", 1),
                        templateKind = obj.optString("templateKind", "legacy"),
                        route = obj.optString("route", "legacy_bitmap_fallback"),
                        startUs = startUs,
                        endUs = endUs,
                        needsAlpha = obj.optBoolean("needsAlpha", true),
                        titleBoxes = parseWordBoxes(obj.optJSONArray("titleBoxes")),
                        subtitleBoxes = parseWordBoxes(obj.optJSONArray("subtitleBoxes")),
                        accentColor = obj.optString("accentColor", "#FACC15"),
                        backgroundColor = obj.optString("backgroundColor", "#0F172A"),
                        keyframes = parseKeyframes(obj.optJSONArray("keyframes")),
                        transitionIn = parseTransition(obj.optJSONObject("transitionIn")),
                        transitionOut = parseTransition(obj.optJSONObject("transitionOut"))
                    )
                )
            }
            return list
        }

        private fun parseSubtitles(arr: JSONArray?): List<GlSubtitleLayerSpec> {
            if (arr == null || arr.length() == 0) return emptyList()
            val list = ArrayList<GlSubtitleLayerSpec>(arr.length())
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val startUs = obj.optLong("startUs", 0L).coerceAtLeast(0L)
                val endUs = max(startUs + 1L, obj.optLong("endUs", startUs + 100_000L))
                list.add(
                    GlSubtitleLayerSpec(
                        id = obj.optString("id", "sub_$i"),
                        segmentId = obj.optString("segmentId", "seg_$i"),
                        startUs = startUs,
                        endUs = endUs,
                        preset = obj.optString("preset", "shorts_bold"),
                        fontSizePx = max(12, obj.optInt("fontSizePx", 42)),
                        words = parseWordBoxes(obj.optJSONArray("words")),
                        keyframes = parseKeyframes(obj.optJSONArray("keyframes"))
                    )
                )
            }
            return list
        }
    }
}
