import { MediaScene } from '../types';
import { SceneRenderContext } from './common';
import { renderMediaTemplate } from './templates/mediaTemplates';

export function renderMediaScene(scene: MediaScene, sctx: SceneRenderContext): void {
  renderMediaTemplate(scene, sctx);
}
