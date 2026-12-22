import { GAME_VERSION } from '@idle-party-rpg/shared';
import type { ContentNeeds } from '@idle-party-rpg/shared';
import { MCP_SCHEMA_VERSION } from '../mcp/schemaVersion.js';

const VERSION_PATTERN = /^\d{1,6}(\.\d{1,6}){0,5}$/;

export function isVersionText(value: unknown): value is string {
  return typeof value === 'string' && VERSION_PATTERN.test(value);
}

/** Part by part as numbers: `2026.1.2.10` is newer than `2026.1.2.9`. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map(text => text.split('.').map(Number));
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

export function currentNeeds(): ContentNeeds {
  return { gameVersion: GAME_VERSION, schemaVersion: MCP_SCHEMA_VERSION };
}

export function laterNeeds(a: ContentNeeds, b: ContentNeeds): ContentNeeds {
  const later = (x: string, y: string) => (compareVersions(x, y) >= 0 ? x : y);
  return { gameVersion: later(a.gameVersion, b.gameVersion), schemaVersion: later(a.schemaVersion, b.schemaVersion) };
}

/** Why this server is too old for a version, or null when it can run it. */
export function needsProblem(needs: ContentNeeds | undefined, server: ContentNeeds = currentNeeds()): string | null {
  if (!needs) return null;
  if (!isVersionText(needs.gameVersion) || !isVersionText(needs.schemaVersion)) return 'This version doesn\'t say which game update it was made for. Bring it over again.';
  if (compareVersions(needs.gameVersion, server.gameVersion) > 0) {
    return `This version was made for game update ${needs.gameVersion}. This server runs ${server.gameVersion}. Update the game first.`;
  }
  if (compareVersions(needs.schemaVersion, server.schemaVersion) > 0) {
    return `This version was made for content format ${needs.schemaVersion}. This server knows ${server.schemaVersion}. Update the game first.`;
  }
  return null;
}
