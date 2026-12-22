/** A system that stores usernames. Every one has to be on PlayerManager's list. See docs/architecture/social.md → Renames. */
export interface UsernameKeyed {
  rename(oldUsername: string, newUsername: string): unknown;
}

/** A name to keep for as long as a connection lasts: as a function, it follows a rename. */
export type LiveName = string | (() => string);

export function nameOf(name: LiveName): string {
  return typeof name === 'string' ? name : name();
}

export function renamed(name: string, oldUsername: string, newUsername: string): string {
  return name === oldUsername ? newUsername : name;
}

export function renameMapKey<V>(map: Map<string, V>, oldUsername: string, newUsername: string): void {
  if (!map.has(oldUsername)) return;
  const value = map.get(oldUsername)!;
  map.delete(oldUsername);
  map.set(newUsername, value);
}

/** Keeps the order the names are in. */
export function renameInSet(names: Set<string>, oldUsername: string, newUsername: string): void {
  if (!names.has(oldUsername)) return;
  const all = [...names];
  names.clear();
  for (const name of all) names.add(renamed(name, oldUsername, newUsername));
}

export function renameInList(names: string[], oldUsername: string, newUsername: string): void {
  names.forEach((name, i) => { names[i] = renamed(name, oldUsername, newUsername); });
}

/** Rewrites the given fields of `target` where they hold the old name. */
export function renameFields<T extends object>(target: T, fields: readonly (keyof T)[], oldUsername: string, newUsername: string): void {
  for (const field of fields) {
    if (target[field] === oldUsername) target[field] = newUsername as T[keyof T];
  }
}

/** For keys that are JSON lists with usernames among their parts. */
export function renameInListKey(key: string, oldUsername: string, newUsername: string): string {
  const parts = JSON.parse(key) as string[];
  return JSON.stringify(parts.map(part => renamed(part, oldUsername, newUsername)));
}
