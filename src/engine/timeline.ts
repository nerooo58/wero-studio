import { Scene, SceneTiming } from '../types';

export function buildSceneTimings(scenes: Scene[]): SceneTiming[] {
  let cursor = 0;
  return scenes.map((scene, index) => {
    const duration = Math.max(2, Math.min(30, Number(scene.duration) || 4));
    const start = cursor;
    const end = cursor + duration;
    cursor = end;
    return { scene: { ...scene, duration }, index, start, end };
  });
}

export function getTotalDuration(scenes: Scene[]): number {
  return scenes.reduce((sum, s) => sum + Math.max(2, Math.min(30, Number(s.duration) || 4)), 0);
}

export interface ActiveSceneInfo {
  current: SceneTiming;
  previous: SceneTiming | null;
  localTime: number;
  transitionProgress: number;
  transitionDuration: number;
}

export function resolveSceneAtTime(timings: SceneTiming[], time: number): ActiveSceneInfo | null {
  if (timings.length === 0) return null;

  const total = timings[timings.length - 1].end;
  const safeTime = Math.max(0, Math.min(total, time));

  let activeIdx = timings.length - 1;
  for (let i = 0; i < timings.length; i++) {
    if (safeTime < timings[i].end || i === timings.length - 1) {
      activeIdx = i;
      break;
    }
  }

  const current = timings[activeIdx];
  const previous = activeIdx > 0 ? timings[activeIdx - 1] : null;
  const localTime = Math.max(0, safeTime - current.start);
  const rawTransDur = Math.max(0.2, Math.min(1.2, current.scene.transitionDuration ?? 0.55));
  const transitionDuration =
    previous && current.scene.transition !== 'none'
      ? Math.min(rawTransDur, current.scene.duration * 0.45)
      : 0;
  const transitionProgress =
    transitionDuration > 0 ? Math.min(1, localTime / transitionDuration) : 1;

  return {
    current,
    previous,
    localTime,
    transitionProgress,
    transitionDuration,
  };
}
