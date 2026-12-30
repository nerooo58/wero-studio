package com.nerooo58.werostudio.export.gl

import android.content.Context
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.GlEffect
import androidx.media3.effect.GlShaderProgram

/**
 * Official Media3 GlEffect wrapping WeroShaderProgram for Wero Studio's single-engine
 * GPU export pipeline. Attached after Presentation scaling so NDC word boxes align
 * identically with target output pixels (zero drift).
 */
@UnstableApi
class WeroTimelineGlEffect(
    private val contract: WeroTimelineContractSpec,
    private val segmentStartOffsetUs: Long = 0L,
    private val clipSpec: GlClipSpec? = null
) : GlEffect {
    override fun toGlShaderProgram(context: Context, useHdr: Boolean): GlShaderProgram {
        return WeroShaderProgram(
            useHdr = useHdr,
            contract = contract,
            segmentStartOffsetUs = segmentStartOffsetUs,
            clipSpec = clipSpec
        )
    }
}
