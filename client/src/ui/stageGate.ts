/** Panels beside the game that players leave open. */
export const DOCKED_PANELS = '.map-view-banner, #screen-map[data-sheet="side"] .room-sheet';
const TEXT_FIELD = 'textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="range"])';
const COARSE_POINTER = '(pointer: coarse)';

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

/** Chat covers the game, or the player is typing somewhere. */
export function isChatting(): boolean {
  const { chatOpen, chatLayout, chatTyping } = document.body.dataset;
  return (chatOpen === '1' && chatLayout !== 'column') || chatTyping !== undefined || isWriting();
}

/** Chat beside the game holds the keyboard from the start on a computer, so an empty field alone doesn't count there. */
function isWriting(): boolean {
  const field = document.activeElement;
  if (!field?.matches(TEXT_FIELD)) return false;
  if (window.matchMedia?.(COARSE_POINTER).matches) return true;
  return ((field as HTMLInputElement).value ?? field.textContent ?? '') !== '';
}
