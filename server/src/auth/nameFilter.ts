export const BLOCKED_NAME_REFUSAL = 'That name isn\'t available';

/** Refused anywhere in a name. Only terms that don't turn up inside ordinary words. */
const BLOCKED_ANYWHERE: readonly string[] = [
  'nigger', 'nigga', 'faggot', 'wetback', 'raghead', 'towelhead', 'jigaboo', 'shemale', 'pajeet', 'hitler',
];

/** Refused only as a whole word, because longer ordinary words contain them. */
const BLOCKED_WORDS: ReadonlySet<string> = new Set([
  'fag', 'fags', 'spic', 'spics', 'kike', 'kikes', 'chink', 'chinks', 'gook', 'gooks', 'paki', 'pakis',
  'tranny', 'trannies', 'beaner', 'beaners', 'darkie', 'darkies', 'retard', 'retards',
  'rapist', 'nazi', 'nazis', 'kkk',
]);

const ORDINARY_WORDS = /snigger/g;

const SUBSTITUTIONS: Record<string, string> = {
  '0': 'o', '3': 'e', '4': 'a', '5': 's', '6': 'g', '7': 't', '9': 'g', '@': 'a', $: 's', '!': 'i', '|': 'l',
};

const LOWER_TO_UPPER = /(?<=[a-z])(?=[A-Z])/;

/** Plain lower-case letters. A 1 can stand for i or l, so both readings come back. */
export function plainReadings(text: string): string[] {
  const plain = text.normalize('NFKD').toLowerCase().replace(/[^a-z1]/g, ch => SUBSTITUTIONS[ch] ?? '');
  return [plain.replace(/1/g, 'i'), plain.replace(/1/g, 'l')];
}

/** A slur in a player or guild name, common letter swaps included. See docs/architecture/auth.md. */
export function hasBlockedTerm(name: string): boolean {
  const words = name.split(/[\s_\-.]+/).flatMap(part => part.split(LOWER_TO_UPPER));
  const wholeWords = [...words, ...words.map(word => word.replace(/^\d+|\d+$/g, '')), name, name.replace(/^\d+|\d+$/g, '')];
  if (wholeWords.flatMap(plainReadings).some(word => BLOCKED_WORDS.has(word))) return true;
  return plainReadings(name).some(reading => {
    const text = reading.replace(/(.)\1{2,}/g, '$1$1').replace(ORDINARY_WORDS, '');
    return BLOCKED_ANYWHERE.some(term => text.includes(term));
  });
}

/** The same terms in a longer text. Read word by word, so two ordinary words can't make one between them. */
export function hasBlockedTermInText(text: string): boolean {
  return text.split(/\s+/).some(hasBlockedTerm);
}
