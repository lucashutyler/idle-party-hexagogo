import { wipeRate } from '@idle-party-rpg/shared';
import type { OutcomeFightRow } from '@idle-party-rpg/shared';

/** Share of fights lost, up to and including `max`. */
const STEPS: readonly { max: number; label: string; color: string }[] = [
  { max: 0.01, label: 'Up to 1% lost', color: '#4a4f63' },
  { max: 0.05, label: '1 to 5%', color: '#7a4b52' },
  { max: 0.15, label: '5 to 15%', color: '#a84a3f' },
  { max: 0.3, label: '15 to 30%', color: '#d8572f' },
  { max: Infinity, label: 'Over 30%', color: '#ffa04d' },
];
const NO_RATE = '#262a32';

export function wipeColor(row: OutcomeFightRow | undefined): string {
  const rate = row ? wipeRate(row) : null;
  return rate === null ? NO_RATE : STEPS.find(step => rate <= step.max)!.color;
}

export function wipeLegend(minFights: number): { label: string; color: string }[] {
  return [...STEPS, { label: `Under ${minFights} fights`, color: NO_RATE }];
}

/** "312 fights: 12% lost, 5% auto-retreated". */
export function wipeText(row: OutcomeFightRow | undefined): string {
  if (!row || row.fights === 0) return 'no fights recorded';
  const pct = (count: number): string => `${Math.round((count / row.fights) * 100)}%`;
  return `${row.fights} fights: ${pct(row.results.wipe + row.results.stall)} lost, ${pct(row.results.retreat)} auto-retreated`;
}
