import type { EN } from './en';

export type PluralEntry = { readonly other: string } & Partial<Readonly<Record<Intl.LDMLPluralRule, string>>>;
export type Entry = string | PluralEntry;
export type TextKey = keyof typeof EN;
/** A language's texts; a key left out shows in English. */
export type TextTable = Partial<Record<TextKey, Entry>>;

type Placeholders<S> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;
type NamesOf<K extends TextKey> = Placeholders<(typeof EN)[K] extends string ? (typeof EN)[K] : (typeof EN)[K][keyof (typeof EN)[K]]>;
type CountOf<K extends TextKey> = (typeof EN)[K] extends string ? unknown : { count: number };

export type TextParams<K extends TextKey, V = string | number> = { [N in NamesOf<K>]: V } & CountOf<K>;
/** No second argument for a text without placeholders. */
export type TextArgs<K extends TextKey, V = string | number> = [keyof TextParams<K, V>] extends [never] ? [] : [params: TextParams<K, V>];

const PLACEHOLDER = /\{(\w+)\}/g;

export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map(m => m[1]);
}

export function entryTexts(entry: Entry): string[] {
  return typeof entry === 'string' ? [entry] : Object.values(entry);
}

/** The form for `params.count` in this language, with its placeholders filled by `write`. */
export function formatEntry(
  entry: Entry,
  params: Readonly<Record<string, unknown>>,
  localeTag: string,
  write: (value: unknown) => string,
  writeText: (text: string) => string = text => text,
): string {
  const text = typeof entry === 'string'
    ? entry
    : entry[new Intl.PluralRules(localeTag).select(Number(params.count))] ?? entry.other;
  return writeText(text).replace(PLACEHOLDER, (whole, name: string) => (name in params ? write(params[name]) : whole));
}
