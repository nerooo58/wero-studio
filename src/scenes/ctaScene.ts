import { CtaScene } from '../types';
import { SceneRenderContext } from './common';
import { renderCtaTemplate } from './templates/ctaTemplates';
import { renderEndScreenSafeZoneCta } from '../engine/endScreenSafeZone';

export function renderCtaScene(scene: CtaScene, sctx: SceneRenderContext): void {
  if (scene.endScreenSafeZone && !sctx.isPortrait) {
    renderEndScreenSafeZoneCta(scene, sctx);
    return;
  }
  renderCtaTemplate(scene, sctx);
}

