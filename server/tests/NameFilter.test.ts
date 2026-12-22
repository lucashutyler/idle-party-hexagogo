import { describe, expect, it } from 'vitest';
import { MIN_GUILD_LEVEL } from '@idle-party-rpg/shared';
import { BLOCKED_NAME_REFUSAL, hasBlockedTerm } from '../src/auth/nameFilter.js';
import { GuildStore } from '../src/game/social/GuildStore.js';
import { GuildSystem } from '../src/game/social/GuildSystem.js';

describe('hasBlockedTerm', () => {
  it.each([
    'faggot', 'FAGGOT', 'xXfaggotXx', 'f4gg0t', 'f_a_g_g_o_t', 'fa-gg-ot', 'faggggot', 'fággot', 'f@ggot',
    'fag', 'Big_Fag', 'BigFag', 'fag69', 'f4g', 'n4z1', 'KKK', 'Al11Hitler', 'H1tler',
  ])('refuses %s', (name) => {
    expect(hasBlockedTerm(name)).toBe(true);
  });

  it.each([
    'Scunthorpe', 'Sniggering', 'Spicy_Mage', 'Therapist', 'Pakistan', 'Retardant', 'Gobbledygook', 'Tyranny',
    'Raccoon', 'Leafage', 'Nazir', 'Kikelomo', 'Boss1', 'Testy', 'Knight1999', 'Essex_Knight', 'Night Watch', '12345', '',
  ])('allows %s', (name) => {
    expect(hasBlockedTerm(name)).toBe(false);
  });

  it('applies to guild names', () => {
    const guilds = new GuildSystem(new GuildStore());
    expect(guilds.createGuild('Testy', 'The F4ggots', MIN_GUILD_LEVEL)).toBe(BLOCKED_NAME_REFUSAL);
    expect(typeof guilds.createGuild('Testy', 'Spicy Lanterns', MIN_GUILD_LEVEL)).not.toBe('string');
  });
});
