import { FakeDiscord } from '../server/tests/fakeDiscord';

/** Loaded into the test server before the game, so nothing it does ever reaches Discord. Someone whose id starts with 9 takes messages only from the second try on. */
const discord = new FakeDiscord();
const realFetch = globalThis.fetch;
const triedOnce = new Set<string>();

globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!new URL(url).hostname.endsWith('discord.com')) return realFetch(input, init);
  const shy = /\/channels\/dm-(9\d*)\/messages$/.exec(url)?.[1];
  if (shy) {
    if (triedOnce.has(shy)) discord.closed.delete(shy);
    else discord.closed.add(shy);
    triedOnce.add(shy);
  }
  const before = discord.messages.length;
  const answer = await discord.fetch(input, init);
  for (const { to, content } of discord.messages.slice(before)) console.log(`[DiscordStandIn] ${JSON.stringify({ to, content })}`);
  return answer;
};
