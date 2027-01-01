import { CardsScene } from '../types';
import { SceneRenderContext } from './common';
import { hasPopulatedCardsContent, renderCleanTitleFallbackCard } from './sceneFallbacks';
import { renderCardsTemplate } from './templates/cardsTemplates';

export function renderCardsScene(scene: CardsScene, sctx: SceneRenderContext): void {
  if (!hasPopulatedCardsContent(scene)) {
    renderCleanTitleFallbackCard(scene, sctx);
    return;
  }
  renderCardsTemplate(scene, sctx);
}
