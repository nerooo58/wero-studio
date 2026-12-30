package com.nerooo58.werostudio.export.gl

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.opengl.GLES20
import android.opengl.GLUtils
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * Fixed-budget (64–96 MB) LRU OpenGL texture atlas manager for Wero Studio GL export.
 *
 * 2 GB RAM safety rules:
 * - Strict fixed byte ceiling with LRU eviction of least-recently-used GL textures.
 * - Never allocates 4K textures when target output is <= 1080p.
 * - Prefers RGB565 (2 B/px) when alpha is not required; uses ARGB_8888 (4 B/px) only for alpha layers.
 * - Rasterizes each karaoke word ONCE into a normal/highlight texture pair; shader sweeps progress.
 * - Releases every allocated GL texture cleanly on release().
 */
class WeroTextureAtlasManager(
    budgetBytes: Long,
    private val outputWidth: Int,
    private val outputHeight: Int
) {
    val maxBudgetBytes: Long = WeroTimelineContractSpec.clampAtlasBudget(budgetBytes)

    data class TextureEntry(
        val key: String,
        val texId: Int,
        val width: Int,
        val height: Int,
        val byteSize: Long,
        var lastUsedTick: Long
    )

    data class WordTexturePair(
        val normal: TextureEntry,
        val highlight: TextureEntry
    )

    private val entries = LinkedHashMap<String, TextureEntry>(32, 0.75f, true)
    private var usedBytes: Long = 0L
    private var tickCounter: Long = 0L

    fun getUsedBytes(): Long = usedBytes
    fun getEntryCount(): Int = entries.size

    fun getOrCreateWordPair(word: GlWordBox, layerKey: String): WordTexturePair {
        val baseKey = "w_${layerKey}_${word.text}_${word.fontSizePx}_${word.normalColor}_${word.highlightColor}_${word.highlightMode}"
        val normalEntry = getOrUpload("$baseKey:n") {
            rasterizeWordBitmap(
                word = word,
                highlighted = false,
                needsAlpha = true
            )
        }
        val highlightEntry = getOrUpload("$baseKey:h") {
            rasterizeWordBitmap(
                word = word,
                highlighted = true,
                needsAlpha = true
            )
        }
        return WordTexturePair(normal = normalEntry, highlight = highlightEntry)
    }

    private fun getOrUpload(key: String, createBitmap: () -> Bitmap): TextureEntry {
        val existing = entries[key]
        if (existing != null) {
            existing.lastUsedTick = ++tickCounter
            return existing
        }

        val rawBitmap = createBitmap()
        val safeBitmap = clampBitmapToOutput(rawBitmap, outputWidth, outputHeight)
        val bytesPerPixel = if (safeBitmap.config == Bitmap.Config.RGB_565) 2L else 4L
        val byteSize = safeBitmap.width.toLong() * safeBitmap.height.toLong() * bytesPerPixel

        evictIfNeeded(byteSize)

        val texId = uploadBitmapToTexture(safeBitmap)
        if (safeBitmap !== rawBitmap && !safeBitmap.isRecycled) {
            safeBitmap.recycle()
        }
        if (!rawBitmap.isRecycled) {
            rawBitmap.recycle()
        }

        val entry = TextureEntry(
            key = key,
            texId = texId,
            width = safeBitmap.width,
            height = safeBitmap.height,
            byteSize = byteSize,
            lastUsedTick = ++tickCounter
        )
        entries[key] = entry
        usedBytes += byteSize
        return entry
    }

    private fun evictIfNeeded(incomingBytes: Long) {
        if (incomingBytes > maxBudgetBytes) return
        val iterator = entries.entries.iterator()
        while (usedBytes + incomingBytes > maxBudgetBytes && iterator.hasNext()) {
            val victim = iterator.next().value
            deleteGlTexture(victim.texId)
            usedBytes = max(0L, usedBytes - victim.byteSize)
            iterator.remove()
        }
    }

    private fun rasterizeWordBitmap(
        word: GlWordBox,
        highlighted: Boolean,
        needsAlpha: Boolean
    ): Bitmap {
        val padX = max(6, (word.fontSizePx * 0.2f).toInt())
        val padY = max(4, (word.fontSizePx * 0.16f).toInt())
        val bmpW = max(8, word.width + padX * 2)
        val bmpH = max(12, word.height + padY * 2)
        val config = if (needsAlpha) Bitmap.Config.ARGB_8888 else Bitmap.Config.RGB_565
        val bitmap = Bitmap.createBitmap(bmpW, bmpH, config)
        val canvas = Canvas(bitmap)
        if (needsAlpha) {
            canvas.drawColor(Color.TRANSPARENT)
        } else {
            canvas.drawColor(Color.BLACK)
        }

        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = word.fontSizePx.toFloat()
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            textAlign = Paint.Align.CENTER
        }

        if (highlighted && word.highlightMode == "box_pop" && !word.boxColor.isNullOrBlank()) {
            val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = parseColorSafe(word.highlightColor, Color.YELLOW)
                style = Paint.Style.FILL
            }
            val radius = max(6f, word.fontSizePx * 0.22f)
            canvas.drawRoundRect(RectF(2f, 2f, bmpW - 2f, bmpH - 2f), radius, radius, bgPaint)
        }

        val fontMetrics = paint.fontMetrics
        val baselineY = (bmpH / 2f) - ((fontMetrics.ascent + fontMetrics.descent) / 2f)
        val centerX = bmpW / 2f

        if (!word.strokeColor.isNullOrBlank()) {
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = max(2f, word.fontSizePx * 0.12f)
            paint.strokeJoin = Paint.Join.ROUND
            paint.color = parseColorSafe(word.strokeColor, Color.BLACK)
            canvas.drawText(word.text, centerX, baselineY, paint)
        }

        paint.style = Paint.Style.FILL
        paint.color = when {
            highlighted && word.highlightMode == "box_pop" -> Color.parseColor("#0F172A")
            highlighted -> parseColorSafe(word.highlightColor, Color.YELLOW)
            else -> parseColorSafe(word.normalColor, Color.WHITE)
        }
        canvas.drawText(word.text, centerX, baselineY, paint)

        return bitmap
    }

    private fun clampBitmapToOutput(src: Bitmap, outW: Int, outH: Int): Bitmap {
        val maxLong = max(outW, outH)
        val maxShort = min(outW, outH)
        val capLong = if (maxLong <= 1920) 1920 else maxLong
        val capShort = if (maxShort <= 1080) 1080 else maxShort
        val isLandscape = src.width >= src.height
        val limitW = if (isLandscape) capLong else capShort
        val limitH = if (isLandscape) capShort else capLong
        if (src.width <= limitW && src.height <= limitH) return src
        val scale = min(limitW.toFloat() / src.width.toFloat(), limitH.toFloat() / src.height.toFloat())
        val targetW = max(1, floor(src.width * scale).toInt())
        val targetH = max(1, floor(src.height * scale).toInt())
        return Bitmap.createScaledBitmap(src, targetW, targetH, true)
    }

    private fun uploadBitmapToTexture(bitmap: Bitmap): Int {
        val ids = IntArray(1)
        GLES20.glGenTextures(1, ids, 0)
        val texId = ids[0]
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texId)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bitmap, 0)
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, 0)
        return texId
    }

    private fun deleteGlTexture(texId: Int) {
        if (texId > 0) {
            GLES20.glDeleteTextures(1, intArrayOf(texId), 0)
        }
    }

    private fun parseColorSafe(raw: String?, fallback: Int): Int {
        if (raw.isNullOrBlank()) return fallback
        return try {
            Color.parseColor(raw.trim())
        } catch (_: IllegalArgumentException) {
            fallback
        }
    }

    fun release() {
        for (entry in entries.values) {
            deleteGlTexture(entry.texId)
        }
        entries.clear()
        usedBytes = 0L
    }
}
