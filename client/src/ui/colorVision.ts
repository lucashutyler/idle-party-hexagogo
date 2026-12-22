export const COLOR_VISIONS = ['off', 'redgreen', 'blueyellow'] as const;

export type ColorVisionId = typeof COLOR_VISIONS[number];

const STORAGE_KEY = 'colorVision';

export function savedColorVision(): ColorVisionId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return COLOR_VISIONS.find(id => id === saved) ?? 'off';
  } catch {
    return 'off';
  }
}

/** The palettes are in `styles/color-vision.css`. */
export function applyColorVision(id: ColorVisionId = savedColorVision()): void {
  if (id === 'off') delete document.documentElement.dataset.colorVision;
  else document.documentElement.dataset.colorVision = id;
}

export function setColorVision(id: ColorVisionId): void {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
  applyColorVision(id);
}
