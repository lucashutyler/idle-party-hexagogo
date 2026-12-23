export type GearEffectsId = 'on' | 'off';

const STORAGE_KEY = 'gearEffects';

export function savedGearEffects(): GearEffectsId {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'off' ? 'off' : 'on';
  } catch {
    return 'on';
  }
}

/** `styles/set-look.css` hides the effects while the root says off. */
export function applyGearEffects(id: GearEffectsId = savedGearEffects()): void {
  if (id === 'on') delete document.documentElement.dataset.gearEffects;
  else document.documentElement.dataset.gearEffects = id;
}

export function setGearEffects(id: GearEffectsId): void {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
  applyGearEffects(id);
}
