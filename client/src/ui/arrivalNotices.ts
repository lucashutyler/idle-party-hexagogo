export const ARRIVAL_NOTICE_OPTIONS = [
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
] as const;

export type ArrivalNoticesId = typeof ARRIVAL_NOTICE_OPTIONS[number]['id'];

const STORAGE_KEY = 'arrivalNotices';

let current: ArrivalNoticesId | null = null;

export function savedArrivalNotices(): ArrivalNoticesId {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'off' ? 'off' : 'on';
  } catch {
    return 'on';
  }
}

export function arrivalNoticesOn(): boolean {
  current ??= savedArrivalNotices();
  return current === 'on';
}

export function setArrivalNotices(id: ArrivalNoticesId): void {
  current = id;
  try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }
}
