import { ListScene } from '../types';
import { SceneRenderContext } from './common';
import { renderListTemplate } from './templates/listTemplates';

export function renderListScene(scene: ListScene, sctx: SceneRenderContext): void {
  renderListTemplate(scene, sctx);
}
