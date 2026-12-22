export const DAMAGE_NUMBER_OPTIONS = [
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
] as const;

export type DamageNumbersId = typeof DAMAGE_NUMBER_OPTIONS[number]['id'];

const STORAGE_KEY = 'damageNumbers';

export function savedDamageNumbers(): DamageNumbersId {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'off' ? 'off' : 'on';
  } catch {
    return 'on';
  }
}

let current: DamageNumbersId | null = null;

export function damageNumbersOn(): boolean {
  current ??= savedDamageNumbers();
  return current === 'on';
}

export function setDamageNumbers(id: DamageNumbersId): void {
  current = id;
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
}
