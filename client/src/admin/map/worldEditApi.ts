import type { WorldData, WorldEdit, WorldEditConflict } from '@idle-party-rpg/shared';

export type WorldEditReply =
  | { kind: 'applied'; world: WorldData; applied: WorldEdit; skipped: number }
  | { kind: 'conflict'; world: WorldData; conflicts: WorldEditConflict[] };

/** The server turned the edit down, so sending it again won't help. */
export class WorldEditRefused extends Error {}

/** `draft` is the `?versionId=` query of the draft being edited. */
export async function postWorldEdit(draft: string, edit: WorldEdit, force: boolean): Promise<WorldEditReply> {
  const res = await fetch(`/api/admin/world/edits${draft}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ edit, force }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && Array.isArray(data.conflicts)) return { kind: 'conflict', world: data.world, conflicts: data.conflicts };
  if (res.status === 400 || res.status === 404) throw new WorldEditRefused(data.error || 'The change was refused.');
  if (!res.ok) throw new Error(data.error || `The change was not saved (${res.status}).`);
  return { kind: 'applied', world: data.world, applied: data.applied, skipped: data.skipped };
}

const SHOWN_CONFLICTS = 6;

export function conflictQuestion(conflicts: readonly WorldEditConflict[]): string {
  const why = { changed: 'changed', missing: 'gone', occupied: 'its spot is taken' };
  const lines = conflicts.slice(0, SHOWN_CONFLICTS).map(c =>
    c.reason === 'missing' && !c.name ? '- a room that is gone' : `- ${c.name} (${c.col}, ${c.row}): ${why[c.reason]}`);
  if (conflicts.length > SHOWN_CONFLICTS) lines.push(`- and ${conflicts.length - SHOWN_CONFLICTS} more`);
  return `This draft was changed somewhere else since you loaded it:\n${lines.join('\n')}\n\n`
    + 'OK: go ahead anyway. Changed rooms are overwritten; rooms that are gone or whose spot is taken are skipped.\n'
    + 'Cancel: keep the draft as it is now.';
}
