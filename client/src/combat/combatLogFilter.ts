import type { CombatLogType } from '@idle-party-rpg/shared';
import type { CombatLogLine } from './CombatLogBuffer';

export const LOG_FILTERS = [
  { id: 'damage', label: 'Damage' },
  { id: 'heal', label: 'Healing' },
  { id: 'skill', label: 'Skills' },
  { id: 'loot', label: 'Loot' },
  { id: 'death', label: 'Deaths' },
  { id: 'rooms', label: 'Rooms' },
  { id: 'other', label: 'Other' },
] as const;

export type LogFilterId = typeof LOG_FILTERS[number]['id'];

const STORAGE_KEY = 'combatLogFilters';

const JOURNAL_FILTERS: Partial<Record<CombatLogType, LogFilterId>> = {
  loot: 'loot',
  defeat: 'death',
  move: 'rooms',
  discover: 'rooms',
  opened: 'rooms',
  retreat: 'rooms',
};

export function lineFilter(line: Pick<CombatLogLine, 'type' | 'kind'>): LogFilterId {
  return line.kind ?? JOURNAL_FILTERS[line.type] ?? 'other';
}

/** An empty selection shows every line. */
export function showsLine(selected: ReadonlySet<LogFilterId>, line: Pick<CombatLogLine, 'type' | 'kind'>): boolean {
  return selected.size === 0 || selected.has(lineFilter(line));
}

/** Picking every filter is the same as picking none. */
export function toggleLogFilter(selected: ReadonlySet<LogFilterId>, id: LogFilterId): Set<LogFilterId> {
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  return next.size === LOG_FILTERS.length ? new Set() : next;
}

export function savedLogFilters(): Set<LogFilterId> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(saved)) return new Set();
    return new Set(LOG_FILTERS.map(filter => filter.id).filter(id => saved.includes(id)));
  } catch {
    return new Set();
  }
}

export function saveLogFilters(selected: ReadonlySet<LogFilterId>): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...selected])); } catch { /* private mode */ }
}
