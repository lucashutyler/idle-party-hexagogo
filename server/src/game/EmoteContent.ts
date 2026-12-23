import { emoteFitProblem, emoteProblems } from '@idle-party-rpg/shared';
import type { EmoteDefinition } from '@idle-party-rpg/shared';
import { hasBlockedTermInText } from '../auth/nameFilter.js';

/** What is wrong with one emote. Unlike `emoteProblems` it also knows the words that may not reach room chat. */
export function emoteEntryProblems(raw: unknown): string[] {
  const problems = emoteProblems(raw);
  if (problems.length > 0) return problems;
  const { name, line = '' } = raw as EmoteDefinition;
  return [['name', name], ['line', line]].flatMap(([field, text]) => (hasBlockedTermInText(text) ? [`${field} has a word that isn't allowed.`] : []));
}

/** Why this emote can't be saved among these, or null. The one it replaces doesn't count. */
export function emoteRefusal(emote: EmoteDefinition, all: Iterable<EmoteDefinition>): string | null {
  const problems = emoteEntryProblems(emote);
  if (problems.length > 0) return problems.join(' ');
  return emoteFitProblem(emote, [...all].filter(other => other.id !== emote.id));
}

/** Every problem of a whole catalogue, each told once. */
export function findEmoteIssues(emotes: readonly EmoteDefinition[]): { id: string; message: string }[] {
  return emotes.flatMap((emote, index) => {
    const id = String(emote?.id ?? `#${index}`);
    const misfit = emoteFitProblem(emote, emotes.slice(0, index));
    return [...emoteEntryProblems(emote), ...(misfit ? [misfit] : [])].map(problem => ({ id, message: `Emote '${id}': ${problem}` }));
  });
}
