import { TitleScene } from '../types';
import { SceneRenderContext } from './common';
import { renderTitleTemplate } from './templates/titleTemplates';

export function renderTitleScene(scene: TitleScene, sctx: SceneRenderContext): void {
  renderTitleTemplate(scene, sctx);
}
