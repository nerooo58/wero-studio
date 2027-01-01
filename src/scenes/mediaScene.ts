import { MediaScene } from '../types';
import { SceneRenderContext } from './common';
import { hasAnyLoadedMedia, renderCleanTitleFallbackCard } from './sceneFallbacks';
import { renderMediaTemplate } from './templates/mediaTemplates';

export function renderMediaScene(scene: MediaScene, sctx: SceneRenderContext): void {
  if (sctx.isExport && !hasAnyLoadedMedia(scene, sctx.mediaMap)) {
    renderCleanTitleFallbackCard(scene, sctx, { darkGradientOnly: true });
    return;
  }
  renderMediaTemplate(scene, sctx);
}
