let showing = false;
const listeners = new Set<(showing: boolean) => void>();

/** A cutscene covers the game, so nothing else should open or speak. */
export function cutsceneShowing(): boolean {
  return showing;
}

export function setCutsceneShowing(on: boolean): void {
  if (showing === on) return;
  showing = on;
  for (const listener of [...listeners]) listener(on);
}

/** Called when a cutscene appears and when it has gone. Returns an unsubscribe function. */
export function onCutsceneChange(listener: (showing: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
