import { Scene, SceneType } from '../types';
import { ScenePhaseInfo } from './animations';
import {
  clamp,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutElasticSoft,
  easeOutExpo,
  lerp,
} from './easing';
import { hexToRgba } from './canvasHelpers';

/**
 * Per-template real-world physical motion choreography engine.
 * Every single template across all 6 categories (`title`, `media`, `cards`, `list`, `stat`, `cta`)
 * receives a bespoke 3-phase (enter + hold + exit) motion transform AND optional perimeter cue
 * matching what the template represents in the real world.
 *
 * STRICT SAFETY GUARANTEE:
 * - For `scene.type === 'media'`, NO tint, flash, blur, shimmer, or filter ever touches user pixels.
 *   Only outer card/frame physical transform and perimeter chrome cues (REC dot, bottom ticker line,
 *   cinema edge bars, corner focus brackets) are rendered outside the media content area.
 * - 100% deterministic from `phase` & `localTime` so live preview and exported video match frame-for-frame.
 */

export type ChoreographyArchetype =
  // Title / Opening
  | 'kinetic_burst'
  | 'typewriter_mech'
  | 'diagonal_slash'
  | 'split_curtain'
  | 'marquee_drift'
  | 'cinema_reveal'
  | 'frame_draw'
  | 'stack_converge'
  | 'radar_focus'
  | 'action_slam'
  | 'countdown_pulse'
  | 'chapter_gate'
  | 'vs_clash'
  | 'stamp_thud'
  | 'guide_band'
  | 'news_flash'
  | 'hud_ping'
  | 'hook_tilt'
  | 'contrast_split'
  | 'podium_rise'
  | 'dossier_seal'
  | 'quote_editorial'
  | 'timeline_bridge'
  | 'magazine_poise'
  | 'mystery_creep'
  | 'devlog_boot'
  | 'journey_climb'
  | 'poster_drop'
  | 'alert_jolt'
  // Media (STRICT zero-filter on user media!)
  | 'media_clean_lock'
  | 'media_card_settle'
  | 'media_split_glide'
  | 'media_device_lift'
  | 'media_polaroid_drop'
  | 'media_skew_window'
  | 'media_news_desk'
  | 'media_duo_meet'
  | 'media_rec_lock'
  | 'media_step_track'
  | 'media_cinema_strip'
  | 'media_focus_bracket'
  | 'media_grid_lock'
  | 'media_album_sway'
  | 'media_letterbox'
  // Cards
  | 'folder_pop'
  | 'deck_fan'
  | 'carousel_glide'
  | 'grid_expand'
  | 'stair_cascade'
  | 'spotlight_bob'
  | 'balance_scale'
  | 'orbit_hover'
  | 'stack_deal'
  | 'winner_crown'
  | 'error_reject'
  | 'flip_snap'
  | 'tier_showcase'
  | 'ribbon_sweep'
  // List
  | 'rank_ascend'
  | 'checklist_tick'
  | 'timeline_flow'
  | 'alternate_slide'
  | 'tag_float'
  | 'bar_surge'
  | 'step_stairs'
  | 'tier_rail'
  | 'star_pop'
  | 'cause_chain'
  // Stat
  | 'flip_counter'
  | 'ring_bloom'
  | 'column_spring'
  | 'race_drive'
  | 'record_shine'
  | 'dial_rev'
  | 'xp_charge'
  | 'ticker_live'
  | 'price_stamp'
  | 'radar_lock'
  // CTA
  | 'subscribe_bell'
  | 'endscreen_frame'
  | 'name_horizon'
  | 'ring_ripple'
  | 'drop_thanks'
  | 'credits_scroll'
  | 'poll_bob'
  | 'loop_snap'
  | 'monogram_poise'
  | 'frame_pull'
  // Chart
  | 'chart_clean_settle';

export interface ChoreographyTransform {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  rotation: number; // radians
  alpha: number;
  archetype: ChoreographyArchetype;
  /** Subtle non-destructive overlay cue drawn strictly on safe borders/perimeter */
  chromeCue?:
    | 'none'
    | 'news_ticker'
    | 'stamp_flash'
    | 'vs_spark'
    | 'rec_dot'
    | 'cinema_bars'
    | 'focus_brackets'
    | 'progress_beam'
    | 'crown_glint'
    | 'bell_ripple'
    | 'underline_sweep'
    | 'alert_edge'
    | 'xp_glint';
}

// Canonical easeOutBack & easeOutElasticSoft imported from ./easing

function dampShake(t: number, freq = 34, decay = 8): number {
  const x = clamp(t);
  if (x <= 0 || x >= 1) return 0;
  return Math.sin(x * freq) * Math.exp(-x * decay);
}

// ─────────────────────────────────────────────────────────────────────────────
// Exact 1:1 archetype lookup for EVERY template across all 6 categories
// ─────────────────────────────────────────────────────────────────────────────

const TITLE_MAP: Record<number, ChoreographyArchetype> = {
  1: 'kinetic_burst',
  2: 'typewriter_mech',
  3: 'diagonal_slash',
  4: 'split_curtain',
  5: 'marquee_drift',
  6: 'cinema_reveal',
  7: 'frame_draw',
  8: 'stack_converge',
  9: 'radar_focus',
  10: 'action_slam',
  11: 'countdown_pulse',
  12: 'chapter_gate',
  13: 'vs_clash',
  14: 'stamp_thud',
  15: 'guide_band',
  16: 'news_flash',
  17: 'hud_ping',
  18: 'hook_tilt',
  19: 'contrast_split',
  20: 'podium_rise',
  21: 'dossier_seal',
  22: 'vs_clash',
  23: 'hud_ping',
  24: 'chapter_gate',
  25: 'news_flash',
  26: 'stack_converge',
  27: 'countdown_pulse',
  28: 'hook_tilt',
  29: 'quote_editorial',
  30: 'timeline_bridge',
  31: 'radar_focus',
  32: 'magazine_poise',
  33: 'frame_draw',
  34: 'mystery_creep',
  35: 'podium_rise',
  36: 'devlog_boot',
  37: 'journey_climb',
  38: 'poster_drop',
  39: 'contrast_split',
  40: 'alert_jolt',
};

const MEDIA_MAP: Record<number, ChoreographyArchetype> = {
  1: 'media_clean_lock',
  2: 'media_card_settle',
  3: 'media_split_glide',
  4: 'media_device_lift',
  5: 'media_device_lift',
  6: 'media_polaroid_drop',
  7: 'media_skew_window',
  8: 'media_news_desk',
  9: 'media_duo_meet',
  10: 'media_card_settle',
  11: 'media_rec_lock',
  12: 'media_card_settle',
  13: 'media_focus_bracket',
  14: 'media_step_track',
  15: 'media_duo_meet',
  16: 'media_split_glide',
  17: 'media_step_track',
  18: 'media_cinema_strip',
  19: 'media_focus_bracket',
  20: 'media_grid_lock',
  21: 'media_focus_bracket',
  22: 'media_duo_meet',
  23: 'media_step_track',
  24: 'media_grid_lock',
  25: 'media_rec_lock',
  26: 'media_news_desk',
  27: 'media_album_sway',
  28: 'media_step_track',
  29: 'media_card_settle',
  30: 'media_device_lift',
  31: 'media_device_lift',
  32: 'media_split_glide',
  33: 'media_grid_lock',
  34: 'media_focus_bracket',
  35: 'media_step_track',
  36: 'media_card_settle',
  37: 'media_letterbox',
  38: 'media_duo_meet',
  39: 'media_polaroid_drop',
  40: 'media_album_sway',
};

const CARDS_MAP: Record<number, ChoreographyArchetype> = {
  1: 'folder_pop',
  2: 'deck_fan',
  3: 'carousel_glide',
  4: 'grid_expand',
  5: 'stair_cascade',
  6: 'spotlight_bob',
  7: 'vs_clash',
  8: 'orbit_hover',
  9: 'timeline_bridge',
  10: 'stack_deal',
  11: 'winner_crown',
  12: 'error_reject',
  13: 'spotlight_bob',
  14: 'flip_snap',
  15: 'folder_pop',
  16: 'price_stamp',
  17: 'error_reject',
  18: 'devlog_boot',
  19: 'tier_showcase',
  20: 'ribbon_sweep',
  21: 'tier_showcase',
  22: 'vs_clash',
  23: 'timeline_bridge',
  24: 'error_reject',
  25: 'winner_crown',
  26: 'grid_expand',
  27: 'folder_pop',
  28: 'error_reject',
  29: 'carousel_glide',
  30: 'quote_editorial',
  31: 'spotlight_bob',
  32: 'balance_scale',
  33: 'winner_crown',
  34: 'stair_cascade',
  35: 'ribbon_sweep',
  36: 'news_flash',
  37: 'folder_pop',
  38: 'grid_expand',
  39: 'carousel_glide',
  40: 'stamp_thud',
};

const LIST_MAP: Record<number, ChoreographyArchetype> = {
  1: 'rank_ascend',
  2: 'checklist_tick',
  3: 'timeline_flow',
  4: 'alternate_slide',
  5: 'tag_float',
  6: 'bar_surge',
  7: 'grid_expand',
  8: 'step_stairs',
  9: 'rank_ascend',
  10: 'contrast_split',
  11: 'countdown_pulse',
  12: 'tier_rail',
  13: 'checklist_tick',
  14: 'bar_surge',
  15: 'star_pop',
  16: 'error_reject',
  17: 'timeline_flow',
  18: 'quote_editorial',
  19: 'checklist_tick',
  20: 'devlog_boot',
  21: 'podium_rise',
  22: 'tier_rail',
  23: 'timeline_flow',
  24: 'error_reject',
  25: 'star_pop',
  26: 'timeline_flow',
  27: 'hook_tilt',
  28: 'checklist_tick',
  29: 'tag_float',
  30: 'contrast_split',
  31: 'timeline_flow',
  32: 'podium_rise',
  33: 'contrast_split',
  34: 'checklist_tick',
  35: 'radar_lock',
  36: 'cause_chain',
  37: 'folder_pop',
  38: 'timeline_bridge',
  39: 'error_reject',
  40: 'tag_float',
};

const STAT_MAP: Record<number, ChoreographyArchetype> = {
  1: 'flip_counter',
  2: 'ring_bloom',
  3: 'column_spring',
  4: 'race_drive',
  5: 'contrast_split',
  6: 'record_shine',
  7: 'countdown_pulse',
  8: 'grid_expand',
  9: 'timeline_bridge',
  10: 'journey_climb',
  11: 'dial_rev',
  12: 'winner_crown',
  13: 'flip_counter',
  14: 'record_shine',
  15: 'race_drive',
  16: 'xp_charge',
  17: 'xp_charge',
  18: 'ticker_live',
  19: 'ring_bloom',
  20: 'price_stamp',
  21: 'vs_clash',
  22: 'grid_expand',
  23: 'dial_rev',
  24: 'ring_bloom',
  25: 'journey_climb',
  26: 'column_spring',
  27: 'race_drive',
  28: 'flip_counter',
  29: 'xp_charge',
  30: 'contrast_split',
  31: 'radar_lock',
  32: 'flip_counter',
  33: 'ring_bloom',
  34: 'ticker_live',
  35: 'xp_charge',
  36: 'race_drive',
  37: 'price_stamp',
  38: 'timeline_bridge',
  39: 'dial_rev',
  40: 'bar_surge',
};

const CTA_MAP: Record<number, ChoreographyArchetype> = {
  1: 'subscribe_bell',
  2: 'endscreen_frame',
  3: 'name_horizon',
  4: 'ring_ripple',
  5: 'drop_thanks',
  6: 'contrast_split',
  7: 'marquee_drift',
  8: 'monogram_poise',
  9: 'frame_pull',
  10: 'poll_bob',
  11: 'poll_bob',
  12: 'poll_bob',
  13: 'subscribe_bell',
  14: 'name_horizon',
  15: 'countdown_pulse',
  16: 'credits_scroll',
  17: 'stack_converge',
  18: 'poll_bob',
  19: 'endscreen_frame',
  20: 'loop_snap',
  21: 'subscribe_bell',
  22: 'endscreen_frame',
  23: 'endscreen_frame',
  24: 'poll_bob',
  25: 'poll_bob',
  26: 'stack_converge',
  27: 'monogram_poise',
  28: 'countdown_pulse',
  29: 'name_horizon',
  30: 'contrast_split',
  31: 'frame_pull',
  32: 'name_horizon',
  33: 'countdown_pulse',
  34: 'ring_ripple',
  35: 'stack_converge',
  36: 'endscreen_frame',
  37: 'subscribe_bell',
  38: 'stack_converge',
  39: 'drop_thanks',
  40: 'monogram_poise',
};

export function resolveChoreographyArchetype(
  type: SceneType,
  templateId?: number
): ChoreographyArchetype {
  const id = Math.max(1, templateId || 1);
  switch (type) {
    case 'title':
      return TITLE_MAP[id] ?? 'kinetic_burst';
    case 'media':
      return MEDIA_MAP[id] ?? 'media_card_settle';
    case 'cards':
      return CARDS_MAP[id] ?? 'spotlight_bob';
    case 'list':
      return LIST_MAP[id] ?? 'rank_ascend';
    case 'stat':
      return STAT_MAP[id] ?? 'flip_counter';
    case 'cta':
      return CTA_MAP[id] ?? 'endscreen_frame';
    case 'chart':
      return 'chart_clean_settle';
  }
}

/**
 * Computes a deterministic, subject-matched 3-phase outer transform and optional
 * non-destructive perimeter cue for the given scene at the current render frame.
 */
export function computeTemplateChoreography(
  scene: Scene,
  phase: ScenePhaseInfo,
  localTime: number,
  width: number,
  height: number
): ChoreographyTransform {
  const id = Math.max(1, scene.templateId || 1);
  const archetype = resolveChoreographyArchetype(scene.type, id);

  // Subtle deterministic per-ID phase offset so even templates sharing a family feel distinct
  const seed = ((id * 1.37) % 1) * Math.PI * 2;
  const e = clamp(phase.enterRaw);
  const h = phase.holdRaw;
  const ex = easeInOutCubic(clamp(phase.exitRaw));
  const holdGate = Math.sin(clamp(phase.progress / 0.22) * (Math.PI / 2)) * (1 - ex * 0.7);

  // Scale reference proportionally so 16:9 and 9:16 feel equally crisp
  const u = Math.min(width, height) / 1080;

  // Defaults
  let offsetX = 0;
  let offsetY = 0;
  let scaleX = 1;
  let scaleY = 1;
  let rotation = 0;
  let alpha = 1 - ex * 0.48;
  let chromeCue: ChoreographyTransform['chromeCue'] = 'none';

  switch (archetype) {
    // ── TITLE / OPENING ───────────────────────────────────────────────────
    case 'kinetic_burst': {
      const ee = easeOutBack(e, 1.45);
      scaleX = lerp(0.9, 1, ee) * (1 + Math.sin(localTime * 3.1 + seed) * 0.012 * holdGate) * (1 + ex * 0.06);
      scaleY = scaleX;
      offsetY = (1 - easeOutExpo(e)) * 22 * u - ex * 28 * u;
      alpha = clamp(e * 2.2) * (1 - ex * 0.55);
      break;
    }
    case 'typewriter_mech': {
      // Crisp mechanical line-return tick + calm steady carriage
      const step = Math.floor(e * 10) / 10;
      const tick = dampShake(clamp((localTime - Math.floor(localTime * 4) / 4) * 4), 22, 9);
      offsetX = tick * 1.6 * u * (e < 0.92 ? 1 : 0.2) * holdGate;
      offsetY = (1 - easeOutCubic(step)) * 10 * u - ex * 18 * u;
      scaleX = 1 + Math.sin(localTime * 2.2) * 0.004 * holdGate;
      scaleY = scaleX;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'diagonal_slash': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -58 * u + ex * 52 * u;
      offsetY = (1 - ee) * 26 * u - ex * 24 * u;
      rotation = ((1 - ee) * -0.025 + Math.sin(localTime * 1.8 + seed) * 0.005 * holdGate) + ex * 0.018;
      scaleX = lerp(0.96, 1, ee) * (1 - ex * 0.04);
      scaleY = scaleX;
      break;
    }
    case 'split_curtain': {
      const ee = easeOutExpo(e);
      scaleX = lerp(1.06, 1, ee) * (1 + Math.sin(localTime * 1.6) * 0.008 * holdGate) * (1 + ex * 0.045);
      scaleY = lerp(0.96, 1, ee) * (1 - ex * 0.03);
      offsetY = Math.sin(localTime * 1.5 + seed) * 4 * u * holdGate - ex * 16 * u;
      break;
    }
    case 'marquee_drift': {
      const ee = easeOutCubic(e);
      offsetX = Math.sin(localTime * 0.9 + seed) * 14 * u * holdGate - ex * 56 * u;
      offsetY = (1 - ee) * 16 * u;
      scaleX = lerp(0.97, 1, ee);
      scaleY = scaleX;
      break;
    }
    case 'cinema_reveal': {
      const ee = easeOutExpo(e);
      scaleX = lerp(1.045, 1, ee) * (1 + h * 0.018) * (1 + ex * 0.03);
      scaleY = scaleX;
      offsetY = Math.sin(localTime * 1.2 + seed) * 5 * u * holdGate;
      chromeCue = 'cinema_bars';
      break;
    }
    case 'frame_draw': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.94, 1, ee) * (1 + Math.sin(localTime * 1.9 + seed) * 0.007 * holdGate) * (1 - ex * 0.04);
      scaleY = scaleX;
      offsetY = Math.cos(localTime * 1.6 + seed) * 4 * u * holdGate;
      chromeCue = 'focus_brackets';
      break;
    }
    case 'stack_converge': {
      const ee = easeOutBack(e, 1.3);
      offsetY = (1 - ee) * 34 * u + Math.sin(localTime * 2.1 + seed) * 5 * u * holdGate - ex * 32 * u;
      scaleX = lerp(0.96, 1, easeOutExpo(e)) * (1 - ex * 0.035);
      scaleY = scaleX;
      break;
    }
    case 'radar_focus': {
      const ee = easeOutElasticSoft(e);
      scaleX = lerp(0.91, 1, ee) * (1 + Math.sin(localTime * 3.0 + seed) * 0.011 * holdGate) * (1 - ex * 0.06);
      scaleY = scaleX;
      rotation = Math.sin(localTime * 1.3 + seed) * 0.006 * holdGate;
      chromeCue = 'focus_brackets';
      break;
    }
    case 'action_slam': {
      const ee = easeOutExpo(e);
      const impact = dampShake(clamp((e - 0.18) / 0.55), 38, 9);
      scaleX = lerp(1.16, 1, ee) * (1 + Math.sin(localTime * 3.1 + seed) * 0.008 * holdGate) * (1 - ex * 0.05);
      scaleY = lerp(1.14, 1, ee) * (1 + Math.sin(localTime * 3.1 + seed) * 0.008 * holdGate) * (1 - ex * 0.05);
      offsetX = impact * 10 * u + Math.sin(localTime * 2.1 + seed) * 3 * u * holdGate;
      offsetY = impact * 5 * u + Math.cos(localTime * 1.9 + seed) * 2.5 * u * holdGate - ex * 30 * u;
      rotation = (1 - ee) * -0.02 + impact * 0.005 + Math.sin(localTime * 1.7 + seed) * 0.003 * holdGate;
      break;
    }
    case 'countdown_pulse': {
      const beat = Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 2.1)), 6);
      const ee = easeOutBack(e, 1.8);
      scaleX = lerp(0.88, 1, ee) * (1 + beat * 0.028 * holdGate) * (1 + ex * 0.08);
      scaleY = scaleX;
      alpha = clamp(e * 2.4) * (1 - ex * 0.55);
      chromeCue = 'alert_edge';
      break;
    }
    case 'chapter_gate': {
      const ee = easeOutExpo(e);
      offsetY = (1 - ee) * -28 * u + Math.sin(localTime * 1.4 + seed) * 4 * u * holdGate - ex * 26 * u;
      scaleX = lerp(1.03, 1, ee) * (1 - ex * 0.03);
      scaleY = scaleX;
      chromeCue = 'cinema_bars';
      break;
    }
    case 'vs_clash': {
      // Twin impact rebound + VS spark flare
      const clash = dampShake(clamp((e - 0.16) / 0.55), 44, 8.5);
      const ee = easeOutBack(e, 1.65);
      scaleX = lerp(1.12, 1, ee) * (1 + Math.sin(localTime * 3.6 + seed) * 0.01 * holdGate) * (1 - ex * 0.05);
      scaleY = scaleX;
      offsetX = clash * 12 * u;
      offsetY = Math.sin(localTime * 2.4 + seed) * 3 * u * holdGate;
      chromeCue = 'vs_spark';
      break;
    }
    case 'stamp_thud':
    case 'dossier_seal': {
      // Heavy seal slam from overhead with brief table rattle
      const drop = easeOutExpo(clamp(e / 0.42));
      const rattle = dampShake(clamp((e - 0.36) / 0.5), 46, 9);
      scaleX = lerp(1.2, 1, drop) * (1 - ex * 0.03);
      scaleY = scaleX;
      offsetY = (1 - drop) * -44 * u + rattle * 8 * u - ex * 24 * u;
      offsetX = rattle * 4 * u;
      rotation = lerp(-0.04, 0, drop) + Math.sin(localTime * 1.2 + seed) * 0.004 * holdGate;
      chromeCue = 'stamp_flash';
      break;
    }
    case 'guide_band': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -36 * u + Math.sin(localTime * 1.7 + seed) * 4 * u * holdGate + ex * 38 * u;
      chromeCue = 'progress_beam';
      break;
    }
    case 'news_flash': {
      const ee = easeOutExpo(e);
      const flashShake = dampShake(clamp(e / 0.4), 32, 8);
      offsetX = flashShake * 6 * u + Math.sin(localTime * 2.3 + seed) * 4 * u * holdGate + ex * 44 * u;
      offsetY = Math.cos(localTime * 1.9 + seed) * 2.5 * u * holdGate;
      scaleX = lerp(1.04, 1, ee) * (1 + Math.sin(localTime * 2.8 + seed) * 0.006 * holdGate);
      scaleY = scaleX;
      chromeCue = 'news_ticker';
      break;
    }
    case 'hud_ping': {
      const ee = easeOutElasticSoft(e);
      scaleX = lerp(0.94, 1, ee) * (1 + Math.sin(localTime * 3.8 + seed) * 0.009 * holdGate);
      scaleY = scaleX;
      offsetY = (1 - ee) * -14 * u + Math.sin(localTime * 2.5 + seed) * 4 * u * holdGate - ex * 20 * u;
      chromeCue = 'focus_brackets';
      break;
    }
    case 'hook_tilt': {
      const ee = easeOutBack(e, 1.8);
      const curious = Math.sin(localTime * 2.8 + seed) * 0.017 * holdGate;
      rotation = lerp(-0.035, 0, ee) + curious + ex * 0.025;
      offsetY = (1 - ee) * 24 * u + Math.abs(Math.sin(localTime * 2.8 + seed)) * -6 * u * holdGate - ex * 30 * u;
      scaleX = lerp(0.92, 1, ee) * (1 + Math.sin(localTime * 2.8 + seed) * 0.008 * holdGate);
      scaleY = scaleX;
      break;
    }
    case 'contrast_split': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.95, 1, ee) * (1 + Math.sin(localTime * 2.1 + seed) * 0.008 * holdGate) * (1 - ex * 0.04);
      scaleY = scaleX;
      offsetX = Math.sin(localTime * 1.8 + seed) * 6 * u * holdGate;
      break;
    }
    case 'podium_rise': {
      const ee = easeOutBack(e, 1.35);
      offsetY = (1 - ee) * 42 * u + Math.sin(localTime * 2.0 + seed) * 5 * u * holdGate - ex * 34 * u;
      scaleX = lerp(0.93, 1, ee) * (1 - ex * 0.035);
      scaleY = scaleX;
      chromeCue = 'crown_glint';
      break;
    }
    case 'quote_editorial': {
      const ee = easeOutCubic(e);
      offsetY = (1 - ee) * 20 * u + Math.sin(localTime * 1.2 + seed) * 4 * u * holdGate - ex * 18 * u;
      scaleX = lerp(0.98, 1, ee) * (1 + h * 0.012);
      scaleY = scaleX;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'timeline_bridge': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -30 * u + ex * 30 * u;
      offsetY = Math.sin(localTime * 1.5 + seed) * 4 * u * holdGate;
      chromeCue = 'progress_beam';
      break;
    }
    case 'magazine_poise': {
      const ee = easeOutExpo(e);
      scaleX = lerp(1.035, 1, ee) * (1 + h * 0.016) * (1 - ex * 0.025);
      scaleY = scaleX;
      offsetY = (1 - ee) * 14 * u + Math.sin(localTime * 1.3 + seed) * 3 * u * holdGate;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'mystery_creep': {
      const ee = easeOutCubic(e);
      scaleX = lerp(1.05, 1, ee) * (1 + h * 0.026) * (1 + ex * 0.05);
      scaleY = scaleX;
      rotation = Math.sin(localTime * 1.1 + seed) * 0.008 * holdGate;
      offsetY = Math.sin(localTime * 1.5 + seed) * 5 * u * holdGate;
      break;
    }
    case 'devlog_boot': {
      const ee = easeOutExpo(e);
      offsetY = (1 - ee) * 18 * u + Math.sin(localTime * 1.8 + seed) * 4 * u * holdGate - ex * 22 * u;
      scaleX = lerp(0.96, 1, ee) * (1 + Math.sin(localTime * 2.2 + seed) * 0.006 * holdGate);
      scaleY = scaleX;
      chromeCue = 'progress_beam';
      break;
    }
    case 'journey_climb': {
      const ee = easeOutBack(e, 1.25);
      offsetX = (1 - ee) * -28 * u + h * 8 * u + ex * 30 * u;
      offsetY = (1 - ee) * 28 * u - h * 8 * u - ex * 26 * u;
      chromeCue = 'progress_beam';
      break;
    }
    case 'poster_drop': {
      const ee = easeOutBack(e, 1.3);
      offsetY = (1 - ee) * -36 * u + Math.sin(localTime * 1.7 + seed) * 5 * u * holdGate - ex * 26 * u;
      rotation = (1 - ee) * 0.018 + Math.sin(localTime * 1.3 + seed) * 0.006 * holdGate;
      break;
    }
    case 'alert_jolt': {
      const jolt = dampShake(clamp((e - 0.1) / 0.5), 48, 8);
      const pulse = Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 2.5)), 6);
      offsetX = jolt * 12 * u + Math.sin(localTime * 6.5 + seed) * 1.5 * u * holdGate;
      offsetY = Math.cos(localTime * 3.1 + seed) * 3 * u * holdGate;
      scaleX = lerp(0.92, 1, easeOutBack(e, 1.7)) * (1 + (pulse * 0.022 + Math.sin(localTime * 3.2 + seed) * 0.006) * holdGate);
      scaleY = scaleX;
      chromeCue = 'alert_edge';
      break;
    }

    // ── MEDIA SCENES (ZERO FILTERS/TINTS ON USER PIXELS!) ─────────────────
    case 'media_clean_lock': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.985, 1, ee) * (1 + Math.sin(localTime * 1.2 + seed) * 0.004 * holdGate) * (1 - ex * 0.025);
      scaleY = scaleX;
      offsetY = Math.sin(localTime * 1.0 + seed) * 2.5 * u * holdGate;
      alpha = clamp(0.35 + e * 0.85) * (1 - ex * 0.4);
      break;
    }
    case 'media_card_settle': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.96, 1, ee) * (1 + Math.sin(localTime * 1.3 + seed) * 0.005 * holdGate) * (1 - ex * 0.03);
      scaleY = scaleX;
      offsetY = (1 - ee) * 20 * u - ex * 18 * u;
      alpha = clamp(0.28 + e * 0.9) * (1 - ex * 0.42);
      break;
    }
    case 'media_split_glide': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -28 * u + Math.sin(localTime * 1.1 + seed) * 4 * u * holdGate + ex * 24 * u;
      scaleX = lerp(0.975, 1, ee) * (1 - ex * 0.02);
      scaleY = scaleX;
      alpha = clamp(0.3 + e * 0.9) * (1 - ex * 0.4);
      break;
    }
    case 'media_device_lift': {
      // Lifting phone/monitor cleanly into hand
      const ee = easeOutBack(e, 1.15);
      offsetY = (1 - ee) * 34 * u + Math.sin(localTime * 1.5 + seed) * 5 * u * holdGate - ex * 24 * u;
      scaleX = lerp(0.94, 1, ee) * (1 - ex * 0.035);
      scaleY = lerp(0.92, 1, ee) * (1 - ex * 0.035);
      rotation = lerp(-0.018, 0, ee) + Math.sin(localTime * 1.1 + seed) * 0.005 * holdGate;
      alpha = clamp(0.25 + e * 0.95) * (1 - ex * 0.42);
      break;
    }
    case 'media_polaroid_drop':
    case 'media_album_sway': {
      // Dropping photos onto desk + gentle pinned pendulum sway
      const ee = easeOutBack(e, 1.2);
      offsetY = (1 - ee) * -32 * u + Math.sin(localTime * 1.4 + seed) * 4 * u * holdGate - ex * 22 * u;
      rotation = lerp(id % 2 === 0 ? 0.028 : -0.028, 0, ee) + Math.sin(localTime * 1.25 + seed) * 0.01 * holdGate;
      scaleX = lerp(1.03, 1, easeOutExpo(e)) * (1 - ex * 0.03);
      scaleY = scaleX;
      alpha = clamp(0.28 + e * 0.9) * (1 - ex * 0.4);
      break;
    }
    case 'media_skew_window': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * 26 * u - ex * 26 * u;
      rotation = lerp(0.02, 0, ee) + Math.sin(localTime * 1.4 + seed) * 0.006 * holdGate;
      scaleX = lerp(0.96, 1, ee);
      scaleY = scaleX;
      alpha = clamp(0.3 + e * 0.9) * (1 - ex * 0.42);
      break;
    }
    case 'media_news_desk': {
      const ee = easeOutExpo(e);
      offsetY = (1 - ee) * 18 * u + Math.sin(localTime * 1.3 + seed) * 3 * u * holdGate - ex * 16 * u;
      scaleX = lerp(0.985, 1, ee) * (1 + Math.sin(localTime * 1.1 + seed) * 0.003 * holdGate);
      scaleY = scaleX;
      alpha = clamp(0.35 + e * 0.88) * (1 - ex * 0.4);
      chromeCue = 'news_ticker';
      break;
    }
    case 'media_duo_meet': {
      const ee = easeOutBack(e, 1.1);
      scaleX = lerp(0.96, 1, ee) * (1 + Math.sin(localTime * 1.6 + seed) * 0.004 * holdGate) * (1 - ex * 0.025);
      scaleY = scaleX;
      offsetX = Math.sin(localTime * 1.4 + seed) * 4 * u * holdGate;
      alpha = clamp(0.3 + e * 0.9) * (1 - ex * 0.42);
      chromeCue = 'vs_spark';
      break;
    }
    case 'media_rec_lock': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.98, 1, ee) * (1 + Math.sin(localTime * 1.4 + seed) * 0.004 * holdGate) * (1 - ex * 0.02);
      scaleY = scaleX;
      offsetY = Math.cos(localTime * 1.2 + seed) * 2.5 * u * holdGate;
      alpha = clamp(0.4 + e * 0.85) * (1 - ex * 0.38);
      chromeCue = 'rec_dot';
      break;
    }
    case 'media_step_track': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -22 * u + ex * 22 * u;
      offsetY = Math.sin(localTime * 1.5 + seed) * 3 * u * holdGate;
      alpha = clamp(0.32 + e * 0.9) * (1 - ex * 0.4);
      chromeCue = 'progress_beam';
      break;
    }
    case 'media_cinema_strip':
    case 'media_letterbox': {
      const ee = easeOutExpo(e);
      scaleX = lerp(1.03, 1, ee) * (1 + h * 0.012) * (1 - ex * 0.02);
      scaleY = scaleX;
      alpha = clamp(0.35 + e * 0.9) * (1 - ex * 0.4);
      chromeCue = 'cinema_bars';
      break;
    }
    case 'media_focus_bracket': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.965, 1, ee) * (1 + Math.sin(localTime * 1.8 + seed) * 0.005 * holdGate);
      scaleY = scaleX;
      alpha = clamp(0.3 + e * 0.9) * (1 - ex * 0.4);
      chromeCue = 'focus_brackets';
      break;
    }
    case 'media_grid_lock': {
      const ee = easeOutBack(e, 1.12);
      scaleX = lerp(0.955, 1, ee) * (1 - ex * 0.025);
      scaleY = scaleX;
      offsetY = Math.sin(localTime * 1.3 + seed) * 3 * u * holdGate;
      alpha = clamp(0.32 + e * 0.9) * (1 - ex * 0.42);
      break;
    }

    // ── CARDS ─────────────────────────────────────────────────────────────
    case 'folder_pop': {
      const ee = easeOutBack(e, 1.5);
      offsetY = (1 - ee) * 30 * u + Math.sin(localTime * 2.0 + seed) * 4 * u * holdGate + ex * 28 * u;
      scaleY = lerp(0.9, 1, ee) * (1 - ex * 0.06);
      scaleX = lerp(0.96, 1, ee) * (1 - ex * 0.03);
      break;
    }
    case 'deck_fan': {
      const ee = easeOutBack(e, 1.45);
      rotation = lerp(-0.032, 0, ee) + Math.sin(localTime * 1.8 + seed) * 0.011 * holdGate + ex * 0.025;
      scaleX = lerp(0.92, 1, ee) * (1 - ex * 0.045);
      scaleY = scaleX;
      offsetY = (1 - ee) * 20 * u - ex * 22 * u;
      break;
    }
    case 'carousel_glide': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * 48 * u + Math.sin(localTime * 1.5 + seed) * 10 * u * holdGate - ex * 48 * u;
      offsetY = Math.sin(localTime * 2.0 + seed) * 3 * u * holdGate;
      break;
    }
    case 'grid_expand': {
      const ee = easeOutBack(e, 1.3);
      scaleX = lerp(0.92, 1, ee) * (1 + Math.sin(localTime * 2.0 + seed) * 0.008 * holdGate) * (1 - ex * 0.04);
      scaleY = scaleX;
      break;
    }
    case 'stair_cascade': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -32 * u + Math.cos(localTime * 1.6 + seed) * 4 * u * holdGate + ex * 26 * u;
      offsetY = (1 - ee) * 28 * u + Math.sin(localTime * 1.9 + seed) * 4 * u * holdGate - ex * 26 * u;
      break;
    }
    case 'spotlight_bob': {
      const ee = easeOutCubic(e);
      offsetY = (1 - ee) * 18 * u + Math.sin(localTime * 2.1 + seed) * 7 * u * holdGate - ex * 24 * u;
      scaleX = lerp(0.96, 1, ee) * (1 + Math.sin(localTime * 2.1 + seed) * 0.012 * holdGate);
      scaleY = scaleX;
      break;
    }
    case 'balance_scale': {
      // Genuine seesaw balance oscillation settling calmly
      const ee = easeOutElasticSoft(e);
      const sway = Math.sin(localTime * 1.85 + seed) * 0.016 * holdGate;
      rotation = lerp(-0.045, 0, ee) + sway;
      offsetY = Math.sin(localTime * 1.85 + seed) * 4 * u * holdGate - ex * 22 * u;
      break;
    }
    case 'orbit_hover': {
      const ee = easeOutExpo(e);
      offsetX = Math.cos(localTime * 1.35 + seed) * 10 * u * holdGate;
      offsetY = Math.sin(localTime * 1.35 + seed) * 8 * u * holdGate + (1 - ee) * 16 * u - ex * 24 * u;
      rotation = Math.sin(localTime * 0.9 + seed) * 0.009 * holdGate;
      break;
    }
    case 'stack_deal': {
      const ee = easeOutBack(e, 1.35);
      offsetY = (1 - ee) * -34 * u + Math.sin(localTime * 1.8 + seed) * 4 * u * holdGate + ex * 34 * u;
      rotation = lerp(0.025, 0, ee) + Math.cos(localTime * 1.5 + seed) * 0.006 * holdGate;
      break;
    }
    case 'winner_crown': {
      const ee = easeOutBack(e, 1.5);
      offsetY = (1 - ee) * 28 * u + Math.sin(localTime * 2.0 + seed) * 5 * u * holdGate - ex * 28 * u;
      scaleX = lerp(0.93, 1, ee) * (1 + Math.sin(localTime * 2.5 + seed) * 0.01 * holdGate);
      scaleY = scaleX;
      chromeCue = 'crown_glint';
      break;
    }
    case 'error_reject': {
      // Brief horizontal "nope" shake on enter, then steady clean lock
      const reject = dampShake(clamp((e - 0.14) / 0.52), 42, 8.5);
      offsetX = reject * 11 * u;
      offsetY = Math.sin(localTime * 1.6 + seed) * 3 * u * holdGate - ex * 22 * u;
      chromeCue = 'alert_edge';
      break;
    }
    case 'flip_snap': {
      const ee = easeOutBack(e, 1.25);
      scaleX = lerp(0.76, 1, ee) * (1 - ex * 0.12);
      scaleY = lerp(0.96, 1, easeOutExpo(e));
      rotation = Math.sin(localTime * 1.8 + seed) * 0.006 * holdGate;
      break;
    }
    case 'tier_showcase': {
      const ee = easeOutExpo(e);
      offsetY = (1 - ee) * 24 * u + Math.sin(localTime * 1.6 + seed) * 4 * u * holdGate - ex * 26 * u;
      scaleX = lerp(0.96, 1, ee);
      scaleY = scaleX;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'ribbon_sweep': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -36 * u + Math.sin(localTime * 1.7 + seed) * 5 * u * holdGate + ex * 36 * u;
      scaleX = lerp(0.97, 1, ee) * (1 + Math.sin(localTime * 2.1 + seed) * 0.006 * holdGate);
      scaleY = scaleX;
      chromeCue = 'crown_glint';
      break;
    }

    // ── LIST ──────────────────────────────────────────────────────────────
    case 'rank_ascend': {
      const ee = easeOutBack(e, 1.25);
      offsetY = (1 - ee) * 36 * u + Math.sin(localTime * 2.0 + seed) * 4 * u * holdGate - ex * 30 * u;
      chromeCue = 'crown_glint';
      break;
    }
    case 'checklist_tick': {
      const ee = easeOutExpo(e);
      const tickPulse = Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 1.8 + seed)), 6);
      offsetY = (1 - ee) * 16 * u + (Math.sin(localTime * 2.0 + seed) * 3 - tickPulse * 4) * u * holdGate - ex * 20 * u;
      scaleX = 1 + (tickPulse * 0.01 + Math.sin(localTime * 2.0 + seed) * 0.004) * holdGate;
      scaleY = scaleX;
      chromeCue = 'progress_beam';
      break;
    }
    case 'timeline_flow': {
      const ee = easeOutExpo(e);
      offsetY = (1 - ee) * 24 * u + Math.sin(localTime * 1.3 + seed) * 4 * u * holdGate - ex * 24 * u;
      chromeCue = 'progress_beam';
      break;
    }
    case 'alternate_slide': {
      const ee = easeOutExpo(e);
      offsetX = Math.sin(localTime * 1.7 + seed) * 9 * u * holdGate + (1 - ee) * -22 * u + ex * 22 * u;
      break;
    }
    case 'tag_float': {
      const ee = easeOutBack(e, 1.3);
      offsetY = Math.sin(localTime * 2.2 + seed) * 7 * u * holdGate + (1 - ee) * 18 * u - ex * 20 * u;
      offsetX = Math.cos(localTime * 1.4 + seed) * 5 * u * holdGate;
      scaleX = lerp(0.95, 1, ee);
      scaleY = scaleX;
      break;
    }
    case 'bar_surge': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -30 * u + ex * 24 * u;
      scaleX = lerp(0.96, 1, ee) * (1 + Math.sin(localTime * 2.0 + seed) * 0.007 * holdGate);
      scaleY = 1;
      chromeCue = 'progress_beam';
      break;
    }
    case 'step_stairs': {
      const ee = easeOutBack(e, 1.2);
      offsetX = (1 - ee) * -24 * u + Math.sin(localTime * 1.5 + seed) * 4 * u * holdGate + ex * 26 * u;
      offsetY = (1 - ee) * 24 * u + Math.cos(localTime * 1.8 + seed) * 4 * u * holdGate - ex * 26 * u;
      break;
    }
    case 'tier_rail': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -46 * u + Math.sin(localTime * 1.3 + seed) * 3 * u * holdGate + ex * 40 * u;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'star_pop': {
      const ee = easeOutBack(e, 1.5);
      scaleX = lerp(0.94, 1, ee) * (1 + Math.sin(localTime * 3.0 + seed) * 0.01 * holdGate);
      scaleY = scaleX;
      chromeCue = 'crown_glint';
      break;
    }
    case 'cause_chain': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -28 * u + Math.sin(localTime * 1.8 + seed) * 5 * u * holdGate + ex * 28 * u;
      chromeCue = 'progress_beam';
      break;
    }

    // ── STAT ──────────────────────────────────────────────────────────────
    case 'flip_counter': {
      const ee = easeOutBack(e, 1.35);
      scaleY = lerp(0.86, 1, ee) * (1 - ex * 0.08);
      scaleX = lerp(0.97, 1, easeOutExpo(e));
      offsetY = Math.sin(localTime * 2.6 + seed) * 3 * u * holdGate - ex * 22 * u;
      break;
    }
    case 'ring_bloom': {
      const ee = easeOutElasticSoft(e);
      scaleX = lerp(0.88, 1, ee) * (1 + Math.sin(localTime * 2.2 + seed) * 0.011 * holdGate) * (1 - ex * 0.05);
      scaleY = scaleX;
      rotation = Math.sin(localTime * 1.1 + seed) * 0.008 * holdGate;
      break;
    }
    case 'column_spring': {
      const ee = easeOutBack(e, 1.45);
      offsetY = (1 - ee) * 36 * u - ex * 26 * u;
      scaleY = lerp(0.9, 1, ee) * (1 + Math.sin(localTime * 2.1 + seed) * 0.008 * holdGate);
      scaleX = 1;
      break;
    }
    case 'race_drive': {
      const ee = easeOutExpo(e);
      offsetX = (1 - ee) * -42 * u + Math.sin(localTime * 2.8 + seed) * 4 * u * holdGate + ex * 44 * u;
      chromeCue = 'progress_beam';
      break;
    }
    case 'record_shine': {
      const ee = easeOutBack(e, 1.5);
      scaleX = lerp(0.9, 1, ee) * (1 + Math.sin(localTime * 2.4 + seed) * 0.013 * holdGate);
      scaleY = scaleX;
      chromeCue = 'crown_glint';
      break;
    }
    case 'dial_rev': {
      // Speedometer rev surge + tiny live engine vibration
      const ee = easeOutBack(e, 1.6);
      const revBuzz = Math.sin(localTime * 26 + seed) * 0.9 * u * holdGate;
      scaleX = lerp(0.92, 1, ee) * (1 + Math.sin(localTime * 3.5 + seed) * 0.007 * holdGate);
      scaleY = scaleX;
      offsetX = revBuzz;
      rotation = Math.sin(localTime * 2.2 + seed) * 0.006 * holdGate;
      chromeCue = 'alert_edge';
      break;
    }
    case 'xp_charge': {
      const ee = easeOutExpo(e);
      const surge = Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 1.9 + seed)), 4);
      scaleX = lerp(0.94, 1, ee) * (1 + (surge * 0.016 + Math.sin(localTime * 2.2 + seed) * 0.006) * holdGate);
      scaleY = scaleX;
      offsetY = Math.sin(localTime * 2.0 + seed) * 3 * u * holdGate;
      chromeCue = 'xp_glint';
      break;
    }
    case 'ticker_live': {
      const ee = easeOutExpo(e);
      offsetY = (1 - ee) * 18 * u + Math.sin(localTime * 2.2 + seed) * 3.5 * u * holdGate - ex * 18 * u;
      scaleX = 1 + Math.sin(localTime * 2.6 + seed) * 0.006 * holdGate;
      scaleY = scaleX;
      chromeCue = 'rec_dot';
      break;
    }
    case 'price_stamp': {
      const drop = easeOutExpo(clamp(e / 0.48));
      const rattle = dampShake(clamp((e - 0.42) / 0.45), 36, 9);
      scaleX = lerp(1.16, 1, drop);
      scaleY = scaleX;
      offsetY = (1 - drop) * -28 * u + rattle * 6 * u;
      rotation = lerp(-0.025, 0, drop) + Math.sin(localTime * 1.6 + seed) * 0.005 * holdGate;
      chromeCue = 'crown_glint';
      break;
    }
    case 'radar_lock': {
      const ee = easeOutElasticSoft(e);
      scaleX = lerp(0.9, 1, ee) * (1 + Math.sin(localTime * 2.0 + seed) * 0.009 * holdGate);
      scaleY = scaleX;
      rotation = Math.sin(localTime * 1.2 + seed) * 0.007 * holdGate;
      chromeCue = 'focus_brackets';
      break;
    }

    // ── CTA ───────────────────────────────────────────────────────────────
    case 'subscribe_bell': {
      // Button press bounce + genuine bell swing oscillation
      const ee = easeOutBack(e, 1.55);
      const ringBurst = Math.pow(Math.max(0, Math.sin(localTime * 2.4 + seed)), 2);
      const bellRock = Math.sin(localTime * 12 + seed) * (0.006 + 0.012 * ringBurst) * holdGate;
      scaleX = lerp(0.9, 1, ee) * (1 + (ringBurst * 0.015 + Math.sin(localTime * 2.4 + seed) * 0.005) * holdGate);
      scaleY = scaleX;
      rotation = bellRock;
      offsetY = (1 - ee) * 20 * u + Math.sin(localTime * 2.1 + seed) * 3.5 * u * holdGate - ex * 24 * u;
      chromeCue = 'bell_ripple';
      break;
    }
    case 'endscreen_frame': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.96, 1, ee) * (1 + Math.sin(localTime * 1.4 + seed) * 0.006 * holdGate) * (1 - ex * 0.03);
      scaleY = scaleX;
      chromeCue = 'focus_brackets';
      break;
    }
    case 'name_horizon': {
      const ee = easeOutExpo(e);
      scaleX = lerp(0.96, 1, ee) * (1 + h * 0.016);
      scaleY = scaleX;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'ring_ripple': {
      const ee = easeOutElasticSoft(e);
      scaleX = lerp(0.92, 1, ee) * (1 + Math.sin(localTime * 2.6 + seed) * 0.014 * holdGate);
      scaleY = scaleX;
      chromeCue = 'bell_ripple';
      break;
    }
    case 'drop_thanks': {
      const ee = easeOutBack(e, 1.35);
      offsetY = (1 - ee) * -36 * u + Math.sin(localTime * 1.8 + seed) * 4 * u * holdGate + ex * 26 * u;
      break;
    }
    case 'credits_scroll': {
      // Pure smooth upward cinema credits poise (no bounce/shake!)
      offsetY = (1 - easeOutCubic(e)) * 12 * u - h * 14 * u - ex * 38 * u;
      alpha = clamp(e * 2.0) * (1 - ex * 0.72);
      chromeCue = 'cinema_bars';
      break;
    }
    case 'poll_bob': {
      const ee = easeOutBack(e, 1.5);
      offsetY = (1 - ee) * 22 * u + Math.sin(localTime * 2.8 + seed) * 7 * u * holdGate - ex * 24 * u;
      rotation = Math.sin(localTime * 2.2 + seed) * 0.01 * holdGate;
      break;
    }
    case 'loop_snap': {
      // Matching elastic zoom-in & exit-zoom so Shorts loop seamlessly!
      const ee = easeOutBack(e, 1.8);
      const exitZoom = easeInOutCubic(clamp(phase.exitRaw));
      scaleX = lerp(0.86, 1, ee) * (1 + Math.sin(localTime * 4.2) * 0.018 * holdGate) * lerp(1, 1.14, exitZoom);
      scaleY = scaleX;
      alpha = clamp(e * 2.8) * (1 - exitZoom * 0.6);
      break;
    }
    case 'monogram_poise': {
      const ee = easeOutCubic(e);
      scaleX = lerp(0.94, 1, ee) * (1 + h * 0.02) * (1 - ex * 0.04);
      scaleY = scaleX;
      chromeCue = 'underline_sweep';
      break;
    }
    case 'frame_pull': {
      const ee = easeOutExpo(e);
      scaleX = lerp(1.06, 1, ee) * (1 - h * 0.014) * (1 - ex * 0.08);
      scaleY = scaleX;
      chromeCue = 'cinema_bars';
      break;
    }
    case 'chart_clean_settle': {
      const ee = easeOutCubic(e);
      scaleX = lerp(0.985, 1, ee) * (1 - ex * 0.02);
      scaleY = scaleX;
      offsetY = (1 - ee) * 14 * u;
      alpha = clamp(0.25 + e * 0.9) * (1 - ex * 0.45);
      break;
    }
  }

  return {
    offsetX,
    offsetY,
    scaleX: Math.max(0.5, Number.isFinite(scaleX) ? scaleX : 1),
    scaleY: Math.max(0.5, Number.isFinite(scaleY) ? scaleY : 1),
    rotation: Number.isFinite(rotation) ? rotation : 0,
    alpha: clamp(Number.isFinite(alpha) ? alpha : 1, 0.05, 1),
    archetype,
    chromeCue,
  };
}

/**
 * Draws subtle, subject-matched perimeter motion cues strictly along the outer edges/corners
 * so they reinforce the real-world feel of each template while keeping content crystal-clear
 * and NEVER touching, tinting, or filtering user media pixels.
 */
export function drawChoreographyPerimeterCue(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  transform: ChoreographyTransform,
  phase: ScenePhaseInfo,
  localTime: number,
  width: number,
  height: number,
  accent: string,
  isPortrait: boolean
): void {
  const cue = transform.chromeCue;
  if (!cue || cue === 'none') return;

  const isMedia = scene.type === 'media';
  const e = clamp(phase.enterRaw);
  const ex = easeInOutCubic(clamp(phase.exitRaw));
  const vis = clamp(e * 1.8) * (1 - ex);
  if (vis <= 0.02) return;

  ctx.save();
  ctx.filter = 'none';

  switch (cue) {
    case 'rec_dot': {
      // Crisp pulsing outer REC indicator strictly in top-right perimeter chrome
      const pad = isPortrait ? 38 : 34;
      const pulse = 0.55 + 0.45 * Math.sin(localTime * Math.PI * 2.6);
      const r = isPortrait ? 8 : 7;
      ctx.globalAlpha = vis * (0.45 + 0.55 * pulse);
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(width - pad, pad, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#EF4444', 0.45 * pulse);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(width - pad, pad, r + 5 * pulse, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'news_ticker': {
      // Live broadcast moving bar strictly on the very bottom edge
      const barH = isPortrait ? 6 : 5;
      const y = height - barH;
      ctx.fillStyle = hexToRgba(accent, 0.25 * vis);
      ctx.fillRect(0, y, width, barH);
      const segW = width * 0.28;
      const x = ((localTime * (width * 0.42)) % (width + segW)) - segW;
      ctx.fillStyle = hexToRgba(accent, 0.85 * vis);
      ctx.fillRect(x, y, segW, barH);
      break;
    }
    case 'progress_beam': {
      // Smooth progressive timeline beam strictly on the top edge
      const barH = isPortrait ? 5 : 4;
      const p = clamp(phase.progress);
      ctx.fillStyle = hexToRgba(accent, 0.16 * vis);
      ctx.fillRect(0, 0, width, barH);
      ctx.fillStyle = hexToRgba(accent, 0.85 * vis);
      ctx.fillRect(0, 0, width * p, barH);
      // Tiny glowing lead dot
      ctx.fillStyle = '#FFFFFF';
      ctx.globalAlpha = vis * 0.9;
      ctx.beginPath();
      ctx.arc(Math.max(4, width * p), barH / 2, barH * 0.9, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'cinema_bars': {
      // Theatrical letterbox edge bands sliding open/shut gently
      const maxBar = isPortrait ? 22 : 16;
      const open = easeOutExpo(e);
      const close = ex;
      const hBar = maxBar * (lerp(1.6, 0.85, open) + close * 0.75);
      ctx.fillStyle = hexToRgba('#000000', 0.34 * vis);
      ctx.fillRect(0, 0, width, hBar);
      ctx.fillRect(0, height - hBar, width, hBar);
      break;
    }
    case 'focus_brackets': {
      // Delicate corner viewfinder brackets locking inward smoothly
      const pad = (isPortrait ? 30 : 28) + (1 - easeOutExpo(e)) * 22;
      const len = isPortrait ? 28 : 26;
      const pulse = 0.65 + 0.35 * Math.sin(localTime * 2.6);
      ctx.strokeStyle = hexToRgba(accent, 0.55 * vis * pulse);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(pad, pad + len); ctx.lineTo(pad, pad); ctx.lineTo(pad + len, pad);
      ctx.moveTo(width - pad - len, pad); ctx.lineTo(width - pad, pad); ctx.lineTo(width - pad, pad + len);
      ctx.moveTo(pad, height - pad - len); ctx.lineTo(pad, height - pad); ctx.lineTo(pad + len, height - pad);
      ctx.moveTo(width - pad - len, height - pad); ctx.lineTo(width - pad, height - pad); ctx.lineTo(width - pad, height - pad - len);
      ctx.stroke();
      break;
    }
    case 'underline_sweep': {
      if (isMedia) break;
      const sweep = easeOutExpo(clamp((e - 0.12) / 0.75));
      const barW = width * 0.42 * sweep;
      const y = height - (isPortrait ? 28 : 22);
      ctx.fillStyle = hexToRgba(accent, 0.62 * vis);
      ctx.fillRect((width - barW) / 2, y, barW, 3);
      break;
    }
    case 'stamp_flash': {
      if (isMedia) break;
      const flash = Math.max(0, 1 - Math.abs(e - 0.42) * 5.2) * (e < 0.7 ? 1 : 0);
      if (flash > 0.01) {
        ctx.strokeStyle = hexToRgba(accent, flash * 0.65);
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, width - 8, height - 8);
      }
      break;
    }
    case 'vs_spark': {
      if (isMedia) break;
      const spark = Math.max(0, 1 - Math.abs(e - 0.25) * 4.5);
      if (spark > 0.02) {
        const len = Math.min(width, height) * 0.14 * spark;
        ctx.strokeStyle = hexToRgba(accent, spark * 0.55);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(width / 2, 0); ctx.lineTo(width / 2, len);
        ctx.moveTo(width / 2, height); ctx.lineTo(width / 2, height - len);
        ctx.stroke();
      }
      break;
    }
    case 'crown_glint':
    case 'xp_glint': {
      if (isMedia) break;
      // Traveling diagonal glint strictly on outer border frame (never washes content)
      const cycle = (localTime * 0.55) % 1;
      const x = width * cycle;
      const grad = ctx.createLinearGradient(x - 140, 0, x + 140, 0);
      const col = cue === 'crown_glint' ? '#F59E0B' : accent;
      grad.addColorStop(0, hexToRgba(col, 0));
      grad.addColorStop(0.5, hexToRgba(col, 0.75 * vis));
      grad.addColorStop(1, hexToRgba(col, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, 4);
      ctx.fillRect(0, height - 4, width, 4);
      break;
    }
    case 'bell_ripple': {
      if (isMedia) break;
      // Subtle radiating concentric ring cue strictly on top-right corner
      const cycle = (localTime * 0.95) % 1;
      const cx = width - (isPortrait ? 58 : 66);
      const cy = isPortrait ? 58 : 54;
      const r = 10 + cycle * 28;
      ctx.strokeStyle = hexToRgba(accent, (1 - cycle) * 0.6 * vis);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'alert_edge': {
      if (isMedia) break;
      const pulse = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(localTime * Math.PI * 2.4)), 4);
      ctx.strokeStyle = hexToRgba('#EF4444', 0.38 * vis * pulse);
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, width - 4, height - 4);
      break;
    }
  }

  ctx.restore();
}
