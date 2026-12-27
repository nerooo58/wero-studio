import { CardsScene } from '../types';
import { SceneRenderContext } from './common';
import { renderCardsTemplate } from './templates/cardsTemplates';

export function renderCardsScene(scene: CardsScene, sctx: SceneRenderContext): void {
  renderCardsTemplate(scene, sctx);
}
