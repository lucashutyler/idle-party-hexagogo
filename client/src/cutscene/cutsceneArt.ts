import type { CutsceneActor, CutsceneArt, CutsceneLayer, CutsceneScript } from '@idle-party-rpg/shared';
import { artworkUrl, placeholderUrl } from '../ui/assets';
import type { Size } from './cutsceneCamera';

/** Whoever watches: they fill `{player}` and the 'player' portrait. */
export interface CutsceneViewer {
  name: string;
  className?: string | null;
  /** The picture an NPC has of their own, instead of the one filed under their id. */
  npcArtworkUrl?: (npcId: string) => string | undefined;
  /** Changing it loads every picture anew. */
  pictureStamp?: number;
}

export const FIRST_PICTURE_WAIT_MS = 1500;

const missing = new Set<string>();
const sizes = new Map<string, Size>();

function artUrls(art: CutsceneArt, viewer: CutsceneViewer): string[] {
  if (art.kind === 'player') return viewer.className ? artUrls({ kind: 'class', id: viewer.className }, viewer) : [];
  const own = art.kind === 'npc' ? viewer.npcArtworkUrl?.(art.id) : undefined;
  const urls = [...new Set([...(own ? [own] : []), artworkUrl(art.kind, art.id)])];
  return viewer.pictureStamp === undefined ? urls : urls.map(url => `${url}${url.includes('?') ? '&' : '?'}t=${viewer.pictureStamp}`);
}

/** To try in order. A missing bottom layer becomes a drawn landscape; a missing upper one is left out. */
export function layerUrls(layer: CutsceneLayer, isBottom: boolean, viewer: CutsceneViewer): string[] {
  const label = layer.art.kind === 'player' ? viewer.name : layer.art.id;
  return [...artUrls(layer.art, viewer), ...(isBottom ? [placeholderUrl(label, { w: 1280, h: 720 })] : [])];
}

export function portraitUrls(actor: CutsceneActor, viewer: CutsceneViewer): string[] {
  return [...artUrls(actor.portrait, viewer), placeholderUrl(actorName(actor, viewer))];
}

export function actorName(actor: CutsceneActor, viewer: CutsceneViewer): string {
  return actor.portrait.kind === 'player' ? viewer.name : actor.name;
}

/** Shows the first of `urls` that loads. A picture seen before is ready at once, so a camera move can start with it. */
export function showPicture(img: HTMLImageElement, urls: readonly string[], onReady: (size: Size) => void, onNone: () => void): void {
  const left = urls.filter(url => !missing.has(url));
  const tryNext = (): void => {
    const url = left.shift();
    if (url === undefined) return onNone();
    const known = sizes.get(url);
    if (!known) {
      img.onload = () => {
        const size = { w: img.naturalWidth || 16, h: img.naturalHeight || 9 };
        sizes.set(url, size);
        onReady(size);
      };
    }
    img.onerror = () => {
      missing.add(url);
      tryNext();
    };
    img.src = url;
    if (known) onReady(known);
  };
  tryNext();
}

function preload(urls: readonly string[]): Promise<void> {
  return new Promise(resolve => showPicture(new Image(), urls, () => resolve(), resolve));
}

/** The first backdrop after step `after`. */
export function preloadBackdrop(script: CutsceneScript, after: number, viewer: CutsceneViewer): Promise<unknown> {
  const step = script.steps.slice(after + 1).find(s => s.kind === 'backdrop');
  if (step?.kind !== 'backdrop') return Promise.resolve();
  return Promise.all(step.layers.map((layer, i) => preload(layerUrls(layer, i === 0, viewer))));
}

/** The opening pictures, or as many as came in time. */
export function preloadOpening(script: CutsceneScript, viewer: CutsceneViewer): Promise<unknown> {
  missing.clear();
  sizes.clear();
  return Promise.race([
    Promise.all([preloadBackdrop(script, -1, viewer), ...script.cast.map(actor => preload(portraitUrls(actor, viewer)))]),
    new Promise(resolve => { setTimeout(resolve, FIRST_PICTURE_WAIT_MS); }),
  ]);
}
