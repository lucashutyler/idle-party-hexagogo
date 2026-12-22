export const TEXT_SIZES = [
  { id: 'normal', label: 'Normal', scale: 1 },
  { id: 'large', label: 'Large', scale: 1.15 },
  { id: 'largest', label: 'Largest', scale: 1.3 },
] as const;

export type TextSizeId = typeof TEXT_SIZES[number]['id'];

const STORAGE_KEY = 'textSize';

export function savedTextSize(): TextSizeId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return TEXT_SIZES.find(size => size.id === saved)?.id ?? 'normal';
  } catch {
    return 'normal';
  }
}

export function textScale(id: TextSizeId = savedTextSize()): number {
  return TEXT_SIZES.find(size => size.id === id)?.scale ?? 1;
}

export function applyTextSize(id: TextSizeId = savedTextSize()): void {
  document.documentElement.style.setProperty('--text-scale', String(textScale(id)));
}

export function setTextSize(id: TextSizeId): void {
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
  applyTextSize(id);
}
