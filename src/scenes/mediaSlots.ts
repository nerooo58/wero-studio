import { MediaScene, MediaSlot } from '../types';

/**
 * Single source of truth for how many media slots each of the 20
 * "Kendi Medya Sahnesi" templates supports:
 * - 13 templates: 1 media slot
 * -  3 templates: 2 media slots (09, 15, 16)
 * -  2 templates: 3 media slots (14, 17)
 * -  2 templates: 4 media slots (18, 20)
 */
export const MEDIA_SLOT_COUNTS: Record<number, number> = {
  1: 1,
  2: 1,
  3: 1,
  4: 1,
  5: 1,
  6: 1,
  7: 1,
  8: 1,
  9: 2,
  10: 1,
  11: 1,
  12: 1,
  13: 1,
  14: 3,
  15: 2,
  16: 2,
  17: 3,
  18: 4,
  19: 1,
  20: 4,
};

export const MEDIA_SLOT_LABELS: Record<number, string[]> = {
  9: ['Sol / Üst', 'Sağ / Alt'],
  14: ['Adım 01', 'Adım 02', 'Adım 03'],
  15: ['Önce', 'Sonra'],
  16: ['Ana Sahne', 'Tepki / Ek'],
  17: ['Ana Sahne', 'Detay 1', 'Detay 2'],
  18: ['Kare 1', 'Kare 2', 'Kare 3', 'Kare 4'],
  20: ['An 01', 'An 02', 'An 03', 'An 04'],
};

export function getMediaSlotCount(templateId: number): number {
  const id = Math.max(1, Math.min(20, templateId || 1));
  return MEDIA_SLOT_COUNTS[id] ?? 1;
}

export function getMediaSlotLabel(templateId: number, slotIndex: number): string {
  const id = Math.max(1, Math.min(20, templateId || 1));
  const custom = MEDIA_SLOT_LABELS[id]?.[slotIndex];
  return custom ? `Medya ${slotIndex + 1} · ${custom}` : `Medya ${slotIndex + 1}`;
}

export function getMediaSlotShortTag(templateId: number, slotIndex: number): string {
  const id = Math.max(1, Math.min(20, templateId || 1));
  return MEDIA_SLOT_LABELS[id]?.[slotIndex] ?? `Medya ${slotIndex + 1}`;
}

/**
 * Resolves all slots for a MediaScene with 100% backward compatibility
 * for older single-media saved projects.
 */
export function getResolvedMediaSlots(scene: MediaScene): MediaSlot[] {
  const count = getMediaSlotCount(scene.templateId);
  const existing = Array.isArray(scene.mediaSlots) ? scene.mediaSlots : [];
  const result: MediaSlot[] = [];

  for (let i = 0; i < count; i++) {
    const raw = existing[i];
    if (i === 0) {
      result.push({
        mediaId: raw?.mediaId ?? scene.mediaId,
        muteVideo: raw?.muteVideo ?? scene.muteVideo ?? true,
        startOffset: raw?.startOffset ?? scene.mediaStartOffset ?? 0,
      });
    } else {
      result.push({
        mediaId: raw?.mediaId,
        muteVideo: raw?.muteVideo ?? true,
        startOffset: raw?.startOffset ?? 0,
      });
    }
  }

  return result;
}

/**
 * Returns an updated MediaScene after patching a specific slot index.
 * Preserves existing slots beyond the current template count so switching
 * templates never accidentally deletes user assignments.
 */
export function updateMediaSlot(
  scene: MediaScene,
  slotIndex: number,
  patch: Partial<MediaSlot>
): MediaScene {
  const needed = Math.max(getMediaSlotCount(scene.templateId), slotIndex + 1);
  const prev = Array.isArray(scene.mediaSlots) ? scene.mediaSlots : [];
  const nextSlots: MediaSlot[] = [];

  for (let i = 0; i < needed; i++) {
    if (i === 0) {
      nextSlots.push({
        mediaId: prev[0]?.mediaId ?? scene.mediaId,
        muteVideo: prev[0]?.muteVideo ?? scene.muteVideo ?? true,
        startOffset: prev[0]?.startOffset ?? scene.mediaStartOffset ?? 0,
      });
    } else if (prev[i]) {
      nextSlots.push({ ...prev[i] });
    } else {
      nextSlots.push({ mediaId: undefined, muteVideo: true, startOffset: 0 });
    }
  }

  // Keep any hidden extra slots intact when patching lower indices
  for (let i = needed; i < prev.length; i++) {
    nextSlots.push({ ...prev[i] });
  }

  const target = nextSlots[slotIndex];
  nextSlots[slotIndex] = {
    mediaId: 'mediaId' in patch ? patch.mediaId : target.mediaId,
    muteVideo: patch.muteVideo !== undefined ? patch.muteVideo : target.muteVideo,
    startOffset: patch.startOffset !== undefined ? patch.startOffset : target.startOffset,
  };

  if (slotIndex === 0) {
    return {
      ...scene,
      mediaId: nextSlots[0].mediaId,
      muteVideo: nextSlots[0].muteVideo,
      mediaStartOffset: nextSlots[0].startOffset,
      mediaSlots: nextSlots,
    };
  }

  return {
    ...scene,
    mediaSlots: nextSlots,
  };
}

/**
 * Returns the deduplicated playback/export directives for every assigned
 * video/image media ID visible in the current template.
 */
export function getActiveMediaPlaybackMap(
  scene: MediaScene
): Map<string, { muteVideo: boolean; startOffset: number }> {
  const map = new Map<string, { muteVideo: boolean; startOffset: number }>();
  const slots = getResolvedMediaSlots(scene);
  for (const slot of slots) {
    if (!slot.mediaId) continue;
    const prev = map.get(slot.mediaId);
    if (!prev) {
      map.set(slot.mediaId, {
        muteVideo: slot.muteVideo,
        startOffset: slot.startOffset || 0,
      });
    } else {
      // Unmute if ANY slot referencing this media wants sound
      map.set(slot.mediaId, {
        muteVideo: prev.muteVideo && slot.muteVideo,
        startOffset: prev.startOffset,
      });
    }
  }
  return map;
}

/**
 * Removes references to a deleted media asset from both legacy mediaId and mediaSlots.
 */
export function clearDeletedMediaFromScene<T extends { mediaId?: string; mediaSlots?: MediaSlot[] }>(
  scene: T,
  mediaId: string
): T {
  const matchLegacy = scene.mediaId === mediaId;
  const matchSlot = Array.isArray(scene.mediaSlots) && scene.mediaSlots.some((s) => s.mediaId === mediaId);
  if (!matchLegacy && !matchSlot) return scene;

  return {
    ...scene,
    mediaId: matchLegacy ? undefined : scene.mediaId,
    ...(Array.isArray(scene.mediaSlots)
      ? {
          mediaSlots: scene.mediaSlots.map((s) =>
            s.mediaId === mediaId ? { ...s, mediaId: undefined } : s
          ),
        }
      : {}),
  };
}
