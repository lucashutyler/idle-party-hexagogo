import type { Account } from './AccountStore.js';

const NO_DEVICE = 'unknown';

/** Accounts by each device token that more than one of them signed in from. */
export function emailsByDevice(accounts: readonly Account[]): Map<string, string[]> {
  const devices = new Map<string, Set<string>>();
  for (const { email, sessionHistory } of accounts) {
    for (const { deviceToken } of sessionHistory ?? []) {
      if (deviceToken === NO_DEVICE) continue;
      const emails = devices.get(deviceToken);
      if (emails) emails.add(email);
      else devices.set(deviceToken, new Set([email]));
    }
  }
  return new Map([...devices].filter(([, emails]) => emails.size > 1).map(([token, emails]) => [token, [...emails]]));
}

/** Accounts linked by a shared device or by one of `known`, directly or through another account. Emails are in order. */
export function sharedDeviceGroups(accounts: readonly Account[], known: readonly (readonly string[])[] = []): string[][] {
  const groupOf = new Map<string, Set<string>>();
  for (const emails of [...emailsByDevice(accounts).values(), ...known.filter(emails => emails.length > 1)]) {
    const joined = new Set(emails);
    for (const email of emails) for (const other of groupOf.get(email) ?? []) joined.add(other);
    for (const email of joined) groupOf.set(email, joined);
  }
  return [...new Set(groupOf.values())].map(group => [...group].sort()).sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}
