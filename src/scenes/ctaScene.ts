import { CtaScene } from '../types';
import { SceneRenderContext } from './common';
import { renderCtaTemplate } from './templates/ctaTemplates';

export function renderCtaScene(scene: CtaScene, sctx: SceneRenderContext): void {
  renderCtaTemplate(scene, sctx);
}
