import { ListScene } from '../types';
import { SceneRenderContext } from './common';
import { hasPopulatedListContent, renderCleanTitleFallbackCard } from './sceneFallbacks';
import { renderListTemplate } from './templates/listTemplates';

export function renderListScene(scene: ListScene, sctx: SceneRenderContext): void {
  if (!hasPopulatedListContent(scene)) {
    renderCleanTitleFallbackCard(scene, sctx);
    return;
  }
  renderListTemplate(scene, sctx);
}
