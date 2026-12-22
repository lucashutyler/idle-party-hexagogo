import type { CutsceneLayer, CutscenePlace, CutsceneScript, CutsceneVeil } from './CutsceneTypes.js';

/** What a scene shows once a step has finished. */
export interface CutsceneStageState {
  layers: readonly CutsceneLayer[];
  alt?: string;
  camera: { x: number; y: number; zoom: number };
  veil: CutsceneVeil;
  actors: readonly { actorId: string; at: CutscenePlace }[];
  /** Set on a `say` step only. */
  line: { actorId?: string; text: string } | null;
}

const CENTRED = { x: 50, y: 50, zoom: 1 };

export const EMPTY_CUTSCENE_STAGE: CutsceneStageState = { layers: [], camera: CENTRED, veil: 'clear', actors: [], line: null };

/** The stage after steps 0 to `index`. A step kind this build doesn't know changes nothing. */
export function cutsceneStageAt(script: Pick<CutsceneScript, 'steps'>, index: number): CutsceneStageState {
  let stage = EMPTY_CUTSCENE_STAGE;
  for (const step of script.steps.slice(0, Math.max(0, index + 1))) {
    stage = { ...stage, line: null };
    switch (step.kind) {
      case 'backdrop':
        stage = { ...stage, layers: step.layers, alt: step.alt, camera: CENTRED };
        break;
      case 'camera':
        stage = { ...stage, camera: { x: step.x, y: step.y, zoom: step.zoom } };
        break;
      case 'fade':
        stage = { ...stage, veil: step.to };
        break;
      case 'enter':
        stage = {
          ...stage,
          actors: [...stage.actors.filter(a => a.actorId !== step.actorId && a.at !== step.at), { actorId: step.actorId, at: step.at }],
        };
        break;
      case 'leave':
        stage = { ...stage, actors: stage.actors.filter(a => a.actorId !== step.actorId) };
        break;
      case 'say':
        stage = { ...stage, line: { ...(step.actorId === undefined ? {} : { actorId: step.actorId }), text: step.text } };
        break;
      default:
        break;
    }
  }
  return stage;
}
