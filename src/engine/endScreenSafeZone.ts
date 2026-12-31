import { CtaScene, OutputLanguage } from '../types';
import { drawRoundedRect, getContrastText, hexToRgba } from './canvasHelpers';
import {
  drawStudioBackground,
  drawSceneText,
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  SceneRenderContext,
} from '../scenes/common';
import { sanitizePromptLeak } from '../aiDirector/promptLeakSanitizer';

export interface SafeZoneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SafeZoneCircle {
  cx: number;
  cy: number;
  r: number;
}

export const END_SCREEN_MIN_DURATION_SEC = 15;
export const END_SCREEN_MAX_DURATION_SEC = 20;
export const END_SCREEN_SHORT_VIDEO_THRESHOLD_SEC = 90;
export const END_SCREEN_SHORT_MIN_SEC = 6;
export const END_SCREEN_SHORT_MAX_SEC = 10;

/**
 * Canonical 16:9 (1920x1080) YouTube End Screen Safe-Zone geometry.
 * Header and footer bands are strictly separated from the 3 clickable YouTube slots
 * so closing text and channel badges never collide with recommended videos or Subscribe.
 */
export const END_SCREEN_LAYOUT_16_9 = {
  width: 1920,
  height: 1080,
  headerZone: { x: 120, y: 88, width: 1680, height: 256 } as SafeZoneRect,
  leftVideoCard: { x: 120, y: 400, width: 576, height: 324 } as SafeZoneRect,
  subscribeCircle: { cx: 960, cy: 562, r: 132 } as SafeZoneCircle,
  rightVideoCard: { x: 1224, y: 400, width: 576, height: 324 } as SafeZoneRect,
  footerZone: { x: 120, y: 786, width: 1680, height: 110 } as SafeZoneRect,
} as const;

export function getCircleBoundingRect(c: SafeZoneCircle): SafeZoneRect {
  return {
    x: c.cx - c.r,
    y: c.cy - c.r,
    width: c.r * 2,
    height: c.r * 2,
  };
}

export function rectsOverlap(a: SafeZoneRect, b: SafeZoneRect): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

/**
 * Viewer-drop closing phrases banned in horizontal End Screen & CTA copy.
 */
export const BANNED_CLOSING_PATTERNS: Array<{ label: string; re: RegExp }> = [
  {
    label: 'bir sonraki videoda görüşürüz',
    re: /(?:^|[\s,!.:\-–—;])b[iİ]r\s+sonrak[iİ]\s+v[iİ]deoda\s+görüşürüz(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'görüşürüz',
    re: /(?:^|[\s,!.:\-–—;])görüşürüz(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'hoşça kalın',
    re: /(?:^|[\s,!.:\-–—;])hoşça\s*kal[ıiIİ]n(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'kendinize iyi bakın',
    re: /(?:^|[\s,!.:\-–—;])kend[iİ]n[iİ]ze\s+[iİ]y[iİ]\s+bak[ıiIİ]n(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'bay bay',
    re: /(?:^|[\s,!.:\-–—;])(?:bay\s*bay|bye\s*bye)(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'bizi izlediğiniz için teşekkürler',
    re: /(?:^|[\s,!.:\-–—;])b[iİ]z[iİ]\s+[iİ]zled[iİ]ğ[iİ]n[iİ]z\s+[iİ]ç[iİ]n\s+teşekkür(?:ler|\s+eder[iİ]m|\s+eder[iİ]z)?(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'izlediğiniz için teşekkürler',
    re: /(?:^|[\s,!.:\-–—;])[iİ]zled[iİ]ğ[iİ]n[iİ]z\s+[iİ]ç[iİ]n\s+teşekkür(?:ler|\s+eder[iİ]m|\s+eder[iİ]z)?(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'teşekkürler izlediğiniz için',
    re: /(?:^|[\s,!.:\-–—;])teşekkür(?:ler)?\s+[iİ]zled[iİ]ğ[iİ]n[iİ]z\s+[iİ]ç[iİ]n(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'video burada bitti',
    re: /(?:^|[\s,!.:\-–—;])v[iİ]deo\s+burada\s+b[iİ]tt[iİ](?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'videonun sonuna geldik',
    re: /(?:^|[\s,!.:\-–—;])v[iİ]deonun\s+sonuna\s+geld[iİ]k(?:$|[\s,!.:\-–—;]*)/gi,
  },
  // English closing clichés banned in horizontal End Screen & CTA copy
  {
    label: 'see you in the next one',
    re: /(?:^|[\s,!.:\-–—;])see\s+you\s+in\s+the\s+next\s+(?:one|video|episode)(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'see you next time',
    re: /(?:^|[\s,!.:\-–—;])see\s+you\s+next\s+time(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'see you soon',
    re: /(?:^|[\s,!.:\-–—;])see\s+you\s+soon(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'see you',
    re: /(?:^|[\s,!.:\-–—;])see\s+(?:you|ya)(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'thanks for watching',
    re: /(?:^|[\s,!.:\-–—;])thanks\s+for\s+watching(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'thank you for watching',
    re: /(?:^|[\s,!.:\-–—;])thank\s+you\s+for\s+watching(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'video is over',
    re: /(?:^|[\s,!.:\-–—;])(?:the\s+)?video\s+is\s+over(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: "that's all folks",
    re: /(?:^|[\s,!.:\-–—;])that'?s\s+all(?:\s+folks)?(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'goodbye',
    re: /(?:^|[\s,!.:\-–—;])good\s*bye(?:$|[\s,!.:\-–—;]*)/gi,
  },
  {
    label: 'bye',
    re: /(?:^|[\s,!.:\-–—;])bye(?:\s+everyone|\s+guys)?(?:$|[\s,!.:\-–—;]*)/gi,
  },
];

export function hasBannedClosingPhrase(input: string): boolean {
  if (!input) return false;
  const lowered = input.toLocaleLowerCase('tr-TR');
  return BANNED_CLOSING_PATTERNS.some((pat) => {
    pat.re.lastIndex = 0;
    return pat.re.test(lowered);
  });
}

export function stripBannedClosingPhrases(input: string): {
  text: string;
  removed: string[];
} {
  let out = input || '';
  const removed: string[] = [];
  for (const pat of BANNED_CLOSING_PATTERNS) {
    pat.re.lastIndex = 0;
    if (pat.re.test(out)) {
      removed.push(pat.label);
      pat.re.lastIndex = 0;
      out = out.replace(pat.re, ' ');
    }
  }
  out = out.replace(/^[,.\-–—:;!\s]+/, '').replace(/\s{2,}/g, ' ').trim();
  if (out.length > 0) {
    out = out.charAt(0).toLocaleUpperCase('tr-TR') + out.slice(1);
  }
  return { text: out, removed };
}

/**
 * Generates a natural curiosity-driven next-video bridge sentence without inventing fake video titles.
 * Always passes output through sanitizePromptLeak.
 */
export function generateNextVideoBridgeText(params: {
  topicTitle?: string;
  videoType?: string;
  customBridgeText?: string;
  outputLanguage?: OutputLanguage;
}): string {
  const isEn = params.outputLanguage === 'en';
  const defaultEn = 'Jump into the next video in this series to see what happens next';
  const defaultTr = 'Aynı serideki diğer deneye yandaki videodan geç';
  const customClean = (params.customBridgeText ?? '').trim();
  if (customClean.length > 0) {
    const stripped = stripBannedClosingPhrases(customClean);
    if (stripped.text.length >= 6) {
      return sanitizePromptLeak({
        candidate: stripped.text,
        defaultFallback: isEn ? defaultEn : defaultTr,
        maxLen: 96,
      });
    }
  }

  const lowerTopic = `${params.topicTitle ?? ''} ${params.videoType ?? ''}`.toLocaleLowerCase(
    isEn ? 'en-US' : 'tr-TR'
  );
  let candidate: string;
  if (isEn) {
    if (/test|experiment|vs|challenge|comparison|battle/.test(lowerTopic)) {
      candidate = 'See how the next challenge escalated in the video beside this';
    } else if (/code|app|software|devlog|project|ai|build|system/.test(lowerTopic)) {
      candidate = 'Watch the next build breakdown right here to skip the same mistake';
    } else if (/guide|tutorial|how|tips|setup|settings|fix/.test(lowerTopic)) {
      candidate = 'Check out the next step that makes the biggest difference on screen';
    } else if (/game|match|round|score|gameplay|tournament/.test(lowerTopic)) {
      candidate = 'Catch the continuation of the turning point in the video right next door';
    } else if (/story|documentary|vlog|journey/.test(lowerTopic)) {
      candidate = 'Find out what changed next in the story inside the linked video';
    } else {
      candidate = 'Continue directly to the next chapter in the video right here';
    }
  } else {
    if (/deney|test|karşılaş|vs|challenge|comparison/.test(lowerTopic)) {
      candidate = 'Bir sonraki deneyde işler nasıl büyüdü, yandaki videoya göz at';
    } else if (/kod|uygulama|yazılım|devlog|proje|ai|yapay zeka/.test(lowerTopic)) {
      candidate = 'Aynı hataya düşmemek için diğer projeyi de incele';
    } else if (/rehber|tutorial|eğitim|nasıl|ipucu|taktik|ayar/.test(lowerTopic)) {
      candidate = 'Asıl farkı oluşturan bir sonraki adımı yandaki videoda izle';
    } else if (/oyun|maç|tur|skor|gameplay|turnuva/.test(lowerTopic)) {
      candidate = 'En kritik kırılma anının devamı hemen yandaki videoda';
    } else if (/belgesel|hikâye|hikaye|story|vlog/.test(lowerTopic)) {
      candidate = 'Hikâyenin devamında nelerin değiştiğini yandaki videoda gör';
    } else {
      candidate = 'Bu konunun bir sonraki adımını kaçırmamak için yandaki videoya geç';
    }
  }

  return sanitizePromptLeak({
    candidate,
    defaultFallback: isEn ? defaultEn : 'Aynı serideki bir sonraki adımı yandaki videodan izle',
    maxLen: 96,
  });
}

/**
 * Computes ideal closing duration for horizontal 16:9 YouTube End Screen:
 * - Standard video (>= 90s): 15–20 sec (ideal 16–18s)
 * - Short video (< 90s): proportionally 6–10 sec
 */
export function computeRecommendedEndScreenDurationSec(bodyDurationSec: number): number {
  const safeBody = Math.max(0, Number(bodyDurationSec) || 0);
  if (safeBody < END_SCREEN_SHORT_VIDEO_THRESHOLD_SEC) {
    // Scale proportionally inside [6, 10] sec for short videos
    const ratio = Math.max(0, Math.min(1, safeBody / END_SCREEN_SHORT_VIDEO_THRESHOLD_SEC));
    return Math.round((END_SCREEN_SHORT_MIN_SEC + ratio * (END_SCREEN_SHORT_MAX_SEC - END_SCREEN_SHORT_MIN_SEC)) * 10) / 10;
  }
  if (safeBody >= 480) return 20;
  if (safeBody >= 240) return 18;
  if (safeBody >= 150) return 16;
  return END_SCREEN_MIN_DURATION_SEC;
}

/**
 * Clean, minimal, matte-pro 16:9 YouTube End Screen safe-zone CTA renderer.
 * Leaves left/right recommended video cards and center subscribe circle completely clear of text/clutter.
 * NEVER draws dashed preview guide boxes (guides live exclusively in drawEndScreenPreviewGuides).
 */
export function renderEndScreenSafeZoneCta(
  scene: CtaScene,
  sctx: SceneRenderContext
): void {
  const { ctx, width, height, palette, phase } = sctx;
  const { headerZone, footerZone } = END_SCREEN_LAYOUT_16_9;

  drawStudioBackground(sctx, 'minimal');

  // Subtle corner frame hairlines strictly in outer margins (outside all clickable slots)
  const marginX = 56;
  const marginY = 48;
  ctx.save();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.24 * (0.7 + 0.3 * phase.enterEased));
  ctx.lineWidth = 2;
  const len = 28;
  ctx.beginPath();
  ctx.moveTo(marginX, marginY + len);
  ctx.lineTo(marginX, marginY);
  ctx.lineTo(marginX + len, marginY);
  ctx.moveTo(width - marginX - len, marginY);
  ctx.lineTo(width - marginX, marginY);
  ctx.lineTo(width - marginX, marginY + len);
  ctx.moveTo(marginX, height - marginY - len);
  ctx.lineTo(marginX, height - marginY);
  ctx.lineTo(marginX + len, height - marginY);
  ctx.moveTo(width - marginX - len, height - marginY);
  ctx.lineTo(width - marginX, height - marginY);
  ctx.lineTo(width - marginX, height - marginY - len);
  ctx.stroke();
  ctx.restore();

  const isEn = sctx.outputLanguage === 'en';
  // TOP SAFE HEADER ZONE: Next-video curiosity bridge headline + optional short subtitle
  const bridgeHeadline =
    (scene.endScreenBridgeText || scene.title || '').trim() ||
    (isEn
      ? 'Continue directly to the next chapter in the video right here'
      : 'Aynı serideki bir sonraki adımı yandaki videodan izle');
  const subRaw = (scene.subtitle || '').trim();
  const locale = isEn ? 'en-US' : 'tr-TR';
  const showSub =
    subRaw.length > 0 &&
    subRaw.toLocaleLowerCase(locale) !== bridgeHeadline.toLocaleLowerCase(locale);

  const centerX = headerZone.x + headerZone.width / 2;

  // Small accent kicker pill above headline
  const kickerText = isEn ? 'NEXT VIDEO' : 'SIRADAKİ VİDEO';
  ctx.save();
  ctx.font = `700 20px ${FONT_MONO}`;
  const kw = ctx.measureText(kickerText).width + 36;
  const kh = 38;
  ctx.fillStyle = hexToRgba(palette.accent, 0.14);
  drawRoundedRect(ctx, centerX - kw / 2, headerZone.y + 8, kw, kh, 19);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.accent, 0.42);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, centerX - kw / 2, headerZone.y + 8, kw, kh, 19);
  ctx.stroke();
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(kickerText, centerX, headerZone.y + 8 + kh / 2 + 1);
  ctx.restore();

  // Main bridge headline strictly clamped inside headerZone
  ctx.save();
  ctx.font = `800 54px ${FONT_DISPLAY}`;
  ctx.fillStyle = palette.text;
  drawSceneText(sctx, bridgeHeadline, centerX, headerZone.y + 104, headerZone.width - 80, 64, {
    align: 'center',
    baseline: 'middle',
    maxLines: 2,
    delayFrac: 0.05,
  });
  ctx.restore();

  if (showSub) {
    ctx.save();
    ctx.font = `500 26px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(palette.muted || palette.text, 0.9);
    drawSceneText(sctx, subRaw, centerX, headerZone.y + 226, headerZone.width - 200, 34, {
      align: 'center',
      baseline: 'middle',
      maxLines: 1,
      delayFrac: 0.14,
    });
    ctx.restore();
  }

  // Subtle horizontal divider rule beneath headerZone (still 40px above video cards)
  ctx.save();
  const ruleGrad = ctx.createLinearGradient(headerZone.x + 220, 0, headerZone.x + headerZone.width - 220, 0);
  ruleGrad.addColorStop(0, hexToRgba(palette.accent, 0));
  ruleGrad.addColorStop(0.5, hexToRgba(palette.accent, 0.35));
  ruleGrad.addColorStop(1, hexToRgba(palette.accent, 0));
  ctx.strokeStyle = ruleGrad;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(headerZone.x + 220, headerZone.y + headerZone.height + 16);
  ctx.lineTo(headerZone.x + headerZone.width - 220, headerZone.y + headerZone.height + 16);
  ctx.stroke();
  ctx.restore();

  // NOTE: Middle clickable YouTube area (leftVideoCard, subscribeCircle, rightVideoCard)
  // is intentionally kept 100% CLEAN — zero text, zero boxes, zero visual clutter!

  // BOTTOM SAFE FOOTER ZONE: Sleek channel strip + CTA label
  const stripY = footerZone.y + 12;
  const stripH = 82;
  const stripW = Math.min(920, footerZone.width);
  const stripX = (width - stripW) / 2;

  ctx.save();
  ctx.fillStyle = hexToRgba(palette.card, 0.86);
  drawRoundedRect(ctx, stripX, stripY, stripW, stripH, 22);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(palette.border || palette.text, 0.16);
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, stripX, stripY, stripW, stripH, 22);
  ctx.stroke();

  const channelLabel = (scene.channelName || '').trim() || 'Wero Studio';
  const handleLabel = (scene.handle || '').trim();
  const buttonLabel = (scene.buttonText || '').trim() || (isEn ? 'Subscribe' : 'Abone Ol');

  // Monogram badge
  const mono = channelLabel
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toLocaleUpperCase(locale) ?? '')
    .join('') || 'W';
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, stripX + 18, stripY + 15, 52, 52, 14);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.font = `800 22px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(mono, stripX + 44, stripY + 42);

  // Channel name + optional handle
  ctx.textAlign = 'left';
  ctx.fillStyle = palette.text;
  ctx.font = `700 26px ${FONT_DISPLAY}`;
  ctx.fillText(channelLabel, stripX + 86, handleLabel ? stripY + 32 : stripY + 42);
  if (handleLabel) {
    ctx.fillStyle = palette.muted;
    ctx.font = `500 18px ${FONT_MONO}`;
    ctx.fillText(handleLabel, stripX + 86, stripY + 57);
  }

  // Right-side compact CTA pill
  ctx.font = `700 20px ${FONT_DISPLAY}`;
  const btnW = Math.max(150, Math.min(260, ctx.measureText(buttonLabel).width + 48));
  const btnH = 48;
  const btnX = stripX + stripW - btnW - 18;
  const btnY = stripY + (stripH - btnH) / 2;
  ctx.fillStyle = palette.accent;
  drawRoundedRect(ctx, btnX, btnY, btnW, btnH, 14);
  ctx.fill();
  ctx.fillStyle = getContrastText(palette.accent);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(buttonLabel, btnX + btnW / 2, btnY + btnH / 2 + 1);
  ctx.restore();
}

/**
 * STRICTLY EDITOR-PREVIEW-ONLY dashed YouTube End Screen placement guides.
 * NEVER call from export pipelines (exporter.ts / cleanExportEngine.ts).
 */
export function drawEndScreenPreviewGuides(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
): void {
  if (width < height) return; // 16:9 only
  const { leftVideoCard, subscribeCircle, rightVideoCard } = END_SCREEN_LAYOUT_16_9;
  const scaleX = width / END_SCREEN_LAYOUT_16_9.width;
  const scaleY = height / END_SCREEN_LAYOUT_16_9.height;

  ctx.save();
  ctx.scale(scaleX, scaleY);
  ctx.setLineDash([12, 10]);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.72)';

  const drawCardGuide = (rect: SafeZoneRect, label: string) => {
    ctx.fillStyle = 'rgba(6, 182, 212, 0.08)';
    drawRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 18);
    ctx.fill();
    drawRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 18);
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(165, 243, 252, 0.92)';
    ctx.font = `700 24px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 - 14);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = `500 18px ${FONT_MONO}`;
    ctx.fillText('Video Kartı · Safe Zone', rect.x + rect.width / 2, rect.y + rect.height / 2 + 20);
    ctx.restore();
  };

  drawCardGuide(leftVideoCard, 'Önerilen Video 1');
  drawCardGuide(rightVideoCard, 'Önerilen Video 2');

  // Center Subscribe Circle
  ctx.fillStyle = 'rgba(16, 185, 129, 0.09)';
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.78)';
  ctx.beginPath();
  ctx.arc(subscribeCircle.cx, subscribeCircle.cy, subscribeCircle.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(167, 243, 208, 0.95)';
  ctx.font = `700 24px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Abone Ol', subscribeCircle.cx, subscribeCircle.cy - 10);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = `500 16px ${FONT_MONO}`;
  ctx.fillText('Safe Zone', subscribeCircle.cx, subscribeCircle.cy + 20);
  ctx.restore();

  // Subtle corner pill reminding user that dashed guides are NEVER exported
  ctx.setLineDash([]);
  const tag = "Önizleme Rehberi · Export'a Basılmaz";
  ctx.font = `600 18px ${FONT_MONO}`;
  const tw = ctx.measureText(tag).width + 28;
  ctx.fillStyle = 'rgba(8, 9, 11, 0.82)';
  drawRoundedRect(ctx, END_SCREEN_LAYOUT_16_9.width - tw - 32, 24, tw, 36, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, END_SCREEN_LAYOUT_16_9.width - tw - 32, 24, tw, 36, 10);
  ctx.stroke();
  ctx.fillStyle = 'rgba(165, 243, 252, 0.95)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, END_SCREEN_LAYOUT_16_9.width - 32 - tw / 2, 43);

  ctx.restore();
}
