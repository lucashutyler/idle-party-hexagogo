import type { FactionDefinition, ReputationChange, ReputationRequirement } from '@idle-party-rpg/shared';
import type { LinkTarget } from '../cutscenes/sceneLinks';
import { escapeHtml, escapeValue } from '../api';
import { option, targetOptions } from './TargetOptions';

type Factions = Readonly<Record<string, FactionDefinition>> | undefined;

export const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

export function factionTargets(factions: Factions): LinkTarget[] {
  return Object.values(factions ?? {}).sort(byName).map(({ id, name }) => ({ id, label: name }));
}

const gateValue = ({ factionId, tier }: ReputationRequirement): string => `${tier}:${factionId}`;

/** Choices for a `requiredReputation`: every tier of every faction, and one that is gone while it is still chosen. */
export function gateOptions(factions: Factions, required: ReputationRequirement | undefined): string {
  const selected = required ? gateValue(required) : '';
  const known = !required || factions?.[required.factionId]?.tiers[required.tier] !== undefined;
  return [
    option(['', 'No standing needed'], selected),
    known ? '' : option([selected, `Not found: ${required.factionId}, tier ${required.tier}`], selected),
    ...Object.values(factions ?? {}).sort(byName).map(({ id, name, tiers }) =>
      `<optgroup label="${escapeHtml(name)}">${tiers.map((tier, i) => option([gateValue({ factionId: id, tier: i }), `${name}: ${tier.name} or better`], selected)).join('')}</optgroup>`),
  ].join('');
}

export function readGate(value: string): ReputationRequirement | undefined {
  const split = value.indexOf(':');
  return split < 0 ? undefined : { factionId: value.slice(split + 1), tier: Number(value.slice(0, split)) };
}

export function reputationRowHtml({ factionId, amount }: Partial<ReputationChange>, factions: Factions): string {
  return `
      <div class="admin-form-row faction-change-row">
        <select class="faction-change-id" aria-label="Faction">${targetOptions(factionTargets(factions), factionId ?? '')}</select>
        <label>Standing<input type="number" class="faction-change-amount" step="1" value="${escapeValue(amount)}"></label>
        <button class="admin-btn admin-btn-sm admin-btn-danger faction-change-remove" type="button" aria-label="Remove">×</button>
      </div>`;
}

/** The rows with a faction chosen. An empty amount reads as 0, which the checks refuse. */
export function readReputationRows(root: ParentNode): ReputationChange[] {
  return [...root.querySelectorAll('.faction-change-row')].map(row => ({
    factionId: row.querySelector<HTMLSelectElement>('.faction-change-id')!.value,
    amount: Number(row.querySelector<HTMLInputElement>('.faction-change-amount')!.value),
  })).filter(({ factionId }) => factionId !== '');
}
