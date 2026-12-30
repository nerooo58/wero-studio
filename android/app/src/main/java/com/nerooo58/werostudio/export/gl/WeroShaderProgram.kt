package com.nerooo58.werostudio.export.gl

import android.opengl.GLES20
import android.opengl.Matrix
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.common.util.GlProgram
import androidx.media3.common.util.GlUtil
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BaseGlShaderProgram
import kotlin.math.max
import kotlin.math.min

/**
 * Custom Media3 GlShaderProgram powering Wero Studio's single-engine GPU export path.
 *
 * Capabilities (GLSL ES 2.0, Mali/Adreno/PowerVR safe):
 * - Renders the base video/image frame with presentationTimeUs-driven transform
 *   (translate, scale, rotate, alpha) and smooth fade/slide/zoom transitions.
 * - Composites pre-rasterized word boxes from WeroTextureAtlasManager with a
 *   hardware-accelerated karaoke highlight wipe (uHighlightProgress) — zero per-frame Paint/StaticLayout.
 * - Releases all GL programs and atlas textures deterministically inside release().
 */
@UnstableApi
class WeroShaderProgram(
    useHdr: Boolean,
    private val contract: WeroTimelineContractSpec,
    private val segmentStartOffsetUs: Long = 0L,
    private val clipSpec: GlClipSpec? = null
) : BaseGlShaderProgram(useHdr, /* texturePoolCapacity = */ 1) {

    private val baseProgram: GlProgram
    private val overlayProgram: GlProgram
    private var outputWidth: Int = contract.width
    private var outputHeight: Int = contract.height
    private var atlasManager: WeroTextureAtlasManager? = null

    private val mvpMatrix = FloatArray(16)

    init {
        try {
            baseProgram = GlProgram(VERTEX_SHADER_ES2, BASE_FRAGMENT_SHADER_ES2)
            overlayProgram = GlProgram(VERTEX_SHADER_ES2, KARAOKE_FRAGMENT_SHADER_ES2)
        } catch (e: GlUtil.GlException) {
            throw VideoFrameProcessingException(e)
        }

        baseProgram.setBufferAttribute(
            "aFramePosition",
            GlUtil.getNormalizedCoordinateBounds(),
            GlUtil.HOMOGENEOUS_COORDINATE_VECTOR_SIZE
        )
        baseProgram.setBufferAttribute(
            "aTexCoords",
            GlUtil.getTextureCoordinateBounds(),
            2
        )
        overlayProgram.setBufferAttribute(
            "aFramePosition",
            GlUtil.getNormalizedCoordinateBounds(),
            GlUtil.HOMOGENEOUS_COORDINATE_VECTOR_SIZE
        )
        overlayProgram.setBufferAttribute(
            "aTexCoords",
            GlUtil.getTextureCoordinateBounds(),
            2
        )
    }

    override fun configure(inputWidth: Int, inputHeight: Int): Size {
        outputWidth = max(1, inputWidth)
        outputHeight = max(1, inputHeight)
        atlasManager?.release()
        atlasManager = WeroTextureAtlasManager(
            budgetBytes = contract.textureAtlasBudgetBytes,
            outputWidth = outputWidth,
            outputHeight = outputHeight
        )
        return Size(outputWidth, outputHeight)
    }

    override fun drawFrame(inputTexId: Int, presentationTimeUs: Long) {
        val timelineUs = segmentStartOffsetUs + max(0L, presentationTimeUs)
        try {
            // 1) Base frame with GPU transform + fade/slide/zoom transition
            Matrix.setIdentityM(mvpMatrix, 0)
            var frameAlpha = 1f
            if (clipSpec != null) {
                val localUs = max(0L, presentationTimeUs)
                val transIn = clipSpec.transitionIn
                if (transIn.type != "none" && transIn.durationUs > 0L && localUs < transIn.durationUs) {
                    val rawT = (localUs.toFloat() / transIn.durationUs.toFloat()).coerceIn(0f, 1f)
                    val eased = WeroTimelineContractSpec.evaluateEasing(rawT, transIn.easing)
                    when (transIn.type) {
                        "fade" -> frameAlpha *= eased
                        "zoom" -> {
                            val s = 1.08f - (0.08f * eased)
                            Matrix.scaleM(mvpMatrix, 0, s, s, 1f)
                            frameAlpha *= min(1f, eased * 1.2f)
                        }
                        "slide" -> {
                            val tx = (1f - eased) * 0.24f
                            Matrix.translateM(mvpMatrix, 0, if (transIn.direction == "right") -tx else tx, 0f, 0f)
                            frameAlpha *= min(1f, eased * 1.2f)
                        }
                    }
                }
                val transOut = clipSpec.transitionOut
                val remUs = max(0L, clipSpec.durationUs - localUs)
                if (transOut.type == "fade" && transOut.durationUs > 0L && remUs < transOut.durationUs) {
                    val outT = (remUs.toFloat() / transOut.durationUs.toFloat()).coerceIn(0f, 1f)
                    frameAlpha *= WeroTimelineContractSpec.evaluateEasing(outT, transOut.easing)
                }
            }

            GLES20.glClearColor(0f, 0f, 0f, 1f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
            GLES20.glDisable(GLES20.GL_BLEND)

            baseProgram.use()
            baseProgram.setSamplerTexIdUniform("uTexSampler", inputTexId, 0)
            baseProgram.setFloatsUniform("uMvpMatrix", mvpMatrix)
            baseProgram.setFloatUniform("uAlpha", frameAlpha.coerceIn(0f, 1f))
            baseProgram.bindAttributesAndUniforms()
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

            // 2) Composite active declarative core layers & karaoke subtitles from LRU texture atlas
            val manager = atlasManager ?: return
            val hasActiveSubtitles = contract.subtitles.any { timelineUs in it.startUs..it.endUs }
            val hasActiveLayers = contract.layers.any {
                it.route == "gl_shader" && timelineUs in it.startUs..it.endUs &&
                    (it.titleBoxes.isNotEmpty() || it.subtitleBoxes.isNotEmpty())
            }
            if (!hasActiveSubtitles && !hasActiveLayers) return

            GLES20.glEnable(GLES20.GL_BLEND)
            GLES20.glBlendFunc(GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA)

            for (layer in contract.layers) {
                if (layer.route != "gl_shader" || timelineUs !in layer.startUs..layer.endUs) continue
                val transform = WeroTimelineContractSpec.evaluateTransform(
                    layer.keyframes,
                    timelineUs - layer.startUs
                )
                if (transform.alpha <= 0.01f) continue
                for (word in layer.titleBoxes) {
                    drawWordBox(manager, word, layer.id, transform, timelineUs, isKaraoke = false)
                }
                for (word in layer.subtitleBoxes) {
                    drawWordBox(manager, word, layer.id, transform, timelineUs, isKaraoke = false)
                }
            }

            for (sub in contract.subtitles) {
                if (timelineUs !in sub.startUs..sub.endUs) continue
                val transform = WeroTimelineContractSpec.evaluateTransform(
                    sub.keyframes,
                    timelineUs - sub.startUs
                )
                if (transform.alpha <= 0.01f) continue
                for (word in sub.words) {
                    drawWordBox(manager, word, sub.id, transform, timelineUs, isKaraoke = true)
                }
            }

            GLES20.glDisable(GLES20.GL_BLEND)
        } catch (e: GlUtil.GlException) {
            throw VideoFrameProcessingException(e)
        }
    }

    private fun drawWordBox(
        manager: WeroTextureAtlasManager,
        word: GlWordBox,
        layerKey: String,
        transform: GlTransform,
        timelineUs: Long,
        isKaraoke: Boolean
    ) {
        val pair = manager.getOrCreateWordPair(word, layerKey)
        val highlightProgress = if (!isKaraoke || word.highlightMode == "none") {
            0f
        } else {
            val span = max(1L, word.endUs - word.startUs)
            when {
                timelineUs < word.startUs -> 0f
                timelineUs >= word.endUs -> 1f
                else -> ((timelineUs - word.startUs).toFloat() / span.toFloat()).coerceIn(0f, 1f)
            }
        }

        // Convert pixel box to NDC coordinates [-1, 1]
        val leftNdc = (word.x.toFloat() / outputWidth.toFloat()) * 2f - 1f
        val rightNdc = ((word.x + word.width).toFloat() / outputWidth.toFloat()) * 2f - 1f
        val topNdc = 1f - (word.y.toFloat() / outputHeight.toFloat()) * 2f
        val bottomNdc = 1f - ((word.y + word.height).toFloat() / outputHeight.toFloat()) * 2f
        val centerX = (leftNdc + rightNdc) * 0.5f
        val centerY = (topNdc + bottomNdc) * 0.5f
        val halfW = (rightNdc - leftNdc) * 0.5f
        val halfH = (topNdc - bottomNdc) * 0.5f

        val wordMvp = FloatArray(16)
        Matrix.setIdentityM(wordMvp, 0)
        Matrix.translateM(wordMvp, 0, centerX + transform.x, centerY + transform.y, 0f)
        if (transform.rotationDeg != 0f) {
            Matrix.rotateM(wordMvp, 0, transform.rotationDeg, 0f, 0f, 1f)
        }
        val activeScale = if (highlightProgress > 0f && highlightProgress < 1f && word.highlightMode == "box_pop") {
            transform.scale * 1.06f
        } else {
            transform.scale
        }
        Matrix.scaleM(wordMvp, 0, halfW * activeScale, halfH * activeScale, 1f)

        overlayProgram.use()
        overlayProgram.setSamplerTexIdUniform("uNormalSampler", pair.normal.texId, 0)
        overlayProgram.setSamplerTexIdUniform("uHighlightSampler", pair.highlight.texId, 1)
        overlayProgram.setFloatsUniform("uMvpMatrix", wordMvp)
        overlayProgram.setFloatUniform("uAlpha", transform.alpha)
        overlayProgram.setFloatUniform("uHighlightProgress", highlightProgress)
        overlayProgram.bindAttributesAndUniforms()
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    }

    override fun release() {
        super.release()
        atlasManager?.release()
        atlasManager = null
        try {
            baseProgram.delete()
            overlayProgram.delete()
        } catch (_: GlUtil.GlException) {
            // Safe cleanup during teardown
        }
    }

    companion object {
        private const val VERTEX_SHADER_ES2 = """
            attribute vec4 aFramePosition;
            attribute vec2 aTexCoords;
            uniform mat4 uMvpMatrix;
            varying vec2 vTexCoords;
            void main() {
                gl_Position = uMvpMatrix * aFramePosition;
                vTexCoords = aTexCoords;
            }
        """

        private const val BASE_FRAGMENT_SHADER_ES2 = """
            precision mediump float;
            uniform sampler2D uTexSampler;
            uniform float uAlpha;
            varying vec2 vTexCoords;
            void main() {
                vec4 color = texture2D(uTexSampler, vTexCoords);
                gl_FragColor = vec4(color.rgb * uAlpha, color.a);
            }
        """

        private const val KARAOKE_FRAGMENT_SHADER_ES2 = """
            precision mediump float;
            uniform sampler2D uNormalSampler;
            uniform sampler2D uHighlightSampler;
            uniform float uAlpha;
            uniform float uHighlightProgress;
            varying vec2 vTexCoords;
            void main() {
                vec2 uv = vec2(vTexCoords.x, 1.0 - vTexCoords.y);
                vec4 baseCol = texture2D(uNormalSampler, uv);
                vec4 hiCol = texture2D(uHighlightSampler, uv);
                float mask = step(vTexCoords.x, uHighlightProgress);
                vec4 mixedCol = mix(baseCol, hiCol, mask);
                gl_FragColor = vec4(mixedCol.rgb, mixedCol.a * uAlpha);
            }
        """
    }
}
