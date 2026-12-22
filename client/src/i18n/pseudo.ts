import { EN } from './en';
import type { Entry, TextKey, TextTable } from './format';

const ACCENTED: Record<string, string> = {
  a: 'á', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'í', j: 'ĵ', k: 'ķ', l: 'ļ', m: 'ɱ',
  n: 'ñ', o: 'ó', p: 'þ', q: 'ɋ', r: 'ŕ', s: 'š', t: 'ţ', u: 'ú', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Á', B: 'Ɓ', C: 'Ç', D: 'Ð', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Í', J: 'Ĵ', K: 'Ķ', L: 'Ļ', M: 'Ṁ',
  N: 'Ñ', O: 'Ó', P: 'Þ', Q: 'Ɋ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Ú', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
};
/** Real translations run about this much longer than English. */
const GROWTH = 0.35;

export function pseudoText(text: string): string {
  const accented = text.split(/(\{\w+\})/).map(part =>
    (part.startsWith('{') ? part : part.replace(/[a-zA-Z]/g, letter => ACCENTED[letter]))).join('');
  return `⟦${accented}${'~'.repeat(Math.ceil(text.length * GROWTH))}⟧`;
}

function pseudoEntry(entry: Entry): Entry {
  if (typeof entry === 'string') return pseudoText(entry);
  return { ...Object.fromEntries(Object.entries(entry).map(([form, text]) => [form, pseudoText(text)])), other: pseudoText(entry.other) };
}

export const PSEUDO: TextTable = Object.fromEntries(
  (Object.keys(EN) as TextKey[]).map(key => [key, pseudoEntry(EN[key])]),
);
