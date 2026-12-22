const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

export const MOTION_OPTIONS = [
  { id: 'auto', label: 'Auto' },
  { id: 'reduced', label: 'Reduced' },
  { id: 'full', label: 'Full' },
] as const;

export type MotionId = typeof MOTION_OPTIONS[number]['id'];

const STORAGE_KEY = 'motion';

let choice: MotionId | null = null;
let deviceQuery: MediaQueryList | null = null;
let override: boolean | null = null;

export function savedMotion(): MotionId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return MOTION_OPTIONS.find(option => option.id === saved)?.id ?? 'auto';
  } catch {
    return 'auto';
  }
}

/** Puts the answer on the root as `data-motion`, which the stylesheets read, and keeps it current. */
export function applyMotion(id: MotionId = savedMotion()): void {
  choice = id;
  document.documentElement.dataset.motion = reducedMotion() ? 'reduced' : 'full';
}

export function setMotion(id: MotionId): void {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
  applyMotion(id);
}

/** The player's Motion setting; on Auto, what the device asks for (tracks changes live). */
export function reducedMotion(): boolean {
  if (override !== null) return override;
  choice ??= savedMotion();
  return choice === 'auto' ? deviceReducesMotion() : choice === 'reduced';
}

/** Test hook: force the reduced-motion answer (`null` goes back to the setting). */
export function setReducedMotionOverride(value: boolean | null): void {
  override = value;
}

function deviceReducesMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (!deviceQuery) {
    deviceQuery = window.matchMedia(REDUCED_QUERY);
    const update = (): void => { if (choice) applyMotion(choice); };
    if (typeof deviceQuery.addEventListener === 'function') deviceQuery.addEventListener('change', update);
    else if (typeof deviceQuery.addListener === 'function') deviceQuery.addListener(update);
  }
  return deviceQuery.matches;
}

/** `el.animate` that degrades to a no-op where the Web Animations API is missing. */
export function fx(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes, opts: number | KeyframeAnimationOptions): Animation | null {
  if (typeof (el as HTMLElement).animate !== 'function') return null;
  try {
    const animation = (el as HTMLElement).animate(keyframes, opts);
    // cancel() rejects `finished`; browsers mark that handled, happy-dom doesn't.
    animation.finished.catch(() => {});
    return animation;
  } catch {
    return null;
  }
}
