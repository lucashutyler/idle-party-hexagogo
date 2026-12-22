import type { CutsceneStageState } from '@idle-party-rpg/shared';

export interface Size {
  w: number;
  h: number;
}

export interface LayerPlace extends Size {
  x: number;
  y: number;
  zoom: number;
}

/** Where a picture of `art` size goes so that it covers the stage, with the camera's focus point as near the middle as its edges allow. */
export function layerPlace(stage: Size, art: Size, camera: CutsceneStageState['camera'], depth = 0): LayerPlace {
  const cover = Math.max(stage.w / art.w, stage.h / art.h);
  const w = art.w * cover;
  const h = art.h * cover;
  const zoom = 1 + (camera.zoom - 1) * (1 - depth);
  return { w, h, zoom, x: pan(stage.w, w * zoom, camera.x, depth), y: pan(stage.h, h * zoom, camera.y, depth) };
}

function pan(stage: number, art: number, focusPct: number, depth: number): number {
  const offset = stage / 2 - (art * (50 + (focusPct - 50) * (1 - depth))) / 100;
  return Math.min(0, Math.max(stage - art, offset));
}
