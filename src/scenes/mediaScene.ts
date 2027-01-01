import { MediaScene } from '../types';
import { SceneRenderContext } from './common';
import { getResolvedMediaSlots } from './mediaSlots';
import { hasAnyLoadedMedia, renderCleanTitleFallbackCard } from './sceneFallbacks';
import { renderMediaTemplate } from './templates/mediaTemplates';

export function renderMediaScene(scene: MediaScene, sctx: SceneRenderContext): void {
  if (!hasAnyLoadedMedia(scene, sctx.mediaMap, sctx.suppressVideoSlotDraw)) {
    const hasAssignedMedia = getResolvedMediaSlots(scene).some((slot) => Boolean(slot.mediaId));
    if (sctx.isExport || hasAssignedMedia) {
      renderCleanTitleFallbackCard(scene, sctx, { darkGradientOnly: true });
      return;
    }
  }
  renderMediaTemplate(scene, sctx);
}
