import type { AnalyticsDevice, AnalyticsPlayerFilter } from '@idle-party-rpg/shared';
import { ALL_CLASS_NAMES } from '@idle-party-rpg/shared';
import { LEVEL_BAND_LABELS } from './levelBands.js';

const DEVICES: readonly AnalyticsDevice[] = ['phone', 'tablet', 'desktop'];
const YES_NO: Record<string, boolean> = { yes: true, no: false };
const MAX_SOURCE_LENGTH = 60;

/** Reads `class`, `device`, `source`, `levels`, `partied`, `guild` and `invited`. Null when one makes no sense. */
export function parsePlayerFilter(query: Record<string, unknown>): AnalyticsPlayerFilter | null {
  const filter: AnalyticsPlayerFilter = {};
  const read = (name: string, apply: (value: string) => boolean): boolean => {
    const value = query[name];
    if (value === undefined || value === '') return true;
    return typeof value === 'string' && apply(value);
  };
  const oneOf = <T extends string>(choices: readonly T[], set: (choice: T) => void) => (value: string): boolean => {
    const choice = choices.find(known => known === value);
    if (choice === undefined) return false;
    set(choice);
    return true;
  };
  const yesNo = (set: (value: boolean) => void) => oneOf(Object.keys(YES_NO), choice => set(YES_NO[choice]));
  const ok = read('class', oneOf(ALL_CLASS_NAMES, value => { filter.className = value; }))
    && read('device', oneOf(DEVICES, value => { filter.device = value; }))
    && read('levels', oneOf(LEVEL_BAND_LABELS, value => { filter.levels = value; }))
    && read('partied', yesNo(value => { filter.partied = value; }))
    && read('guild', yesNo(value => { filter.guilded = value; }))
    && read('invited', yesNo(value => { filter.invited = value; }))
    && read('source', value => {
      filter.source = value;
      return value.length <= MAX_SOURCE_LENGTH;
    });
  return ok ? filter : null;
}
