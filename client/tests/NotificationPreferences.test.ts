import { describe, expect, it } from 'vitest';
import { resolvePreferences } from '../src/ui/NotificationPreferences';

describe('resolvePreferences', () => {
  it('starts an event the player has never seen on its default channels', () => {
    expect(resolvePreferences(undefined).events.chat_mention).toEqual(['in_app']);
  });

  it('leaves a new event off on a channel the player turned off', () => {
    const saved = { events: { dm_received: [] }, channelDisabled: { in_app: true } };
    expect(resolvePreferences(saved).events.chat_mention).toEqual([]);
  });
});
