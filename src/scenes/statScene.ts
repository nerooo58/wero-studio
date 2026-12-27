import { StatScene } from '../types';
import { SceneRenderContext } from './common';
import { renderStatTemplate } from './templates/statTemplates';

export function renderStatScene(scene: StatScene, sctx: SceneRenderContext): void {
  renderStatTemplate(scene, sctx);
}
