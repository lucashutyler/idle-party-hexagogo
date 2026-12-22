type Env = Record<string, string | undefined>;

/**
 * The secrets session cookies are checked against. The first signs new cookies; the rest only keep older ones valid.
 * SESSION_SECRET is never split, whatever it contains: changing how it is read would sign everyone out.
 */
export function sessionSecrets(env: Env): string | string[] {
  const current = env.SESSION_SECRET ?? 'dev-secret';
  const previous = env.SESSION_SECRET_PREVIOUS?.trim();
  if (!current || !previous) return current;
  // A secret may itself hold a comma, so the whole value counts as one too.
  const older = [previous, ...previous.split(',').map(part => part.trim())].filter(Boolean);
  return [...new Set([current, ...older])];
}
