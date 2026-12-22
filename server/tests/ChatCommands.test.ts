import { describe, expect, it } from 'vitest';
import { UNKNOWN_COMMAND, parseChatLine } from '../src/game/social/chatCommands.js';

const top = () => 0.999999999;
const bottom = () => 0;

describe('parseChatLine', () => {
  it.each(['hello', '/ hello', '//', '1/2', '/shrug/', 'use /roll here'])('leaves %j as typed', (text) => {
    expect(parseChatLine(text)).toEqual({ text });
  });

  it('rolls 1 to 100, 1 to N, or dice', () => {
    expect(parseChatLine('/roll', top)).toEqual({ kind: 'roll', text: 'rolled 100 (1 to 100)' });
    expect(parseChatLine('/ROLL 20', bottom)).toEqual({ kind: 'roll', text: 'rolled 1 (1 to 20)' });
    expect(parseChatLine('/roll 2d6', top)).toEqual({ kind: 'roll', text: 'rolled 2d6: 12 (6 + 6)' });
    expect(parseChatLine('/roll d20', top)).toEqual({ kind: 'roll', text: 'rolled 1d20: 20' });
  });

  it.each(['/roll 0', '/roll 1', '/roll -5', '/roll 21d6', '/roll 0d6', '/roll 2d', '/roll 9999999', '/roll abc', '/roll 1e5'])('explains %j', (text) => {
    expect(parseChatLine(text)).toMatch(/^Try \/roll/);
  });

  it('turns /me into an action and needs something to do', () => {
    expect(parseChatLine('/me waves at Mira')).toEqual({ kind: 'action', text: 'waves at Mira' });
    expect(typeof parseChatLine('/me')).toBe('string');
  });

  it('refuses a command it does not know, so a typo is not sent to everyone', () => {
    expect(parseChatLine('/rol 20')).toBe(UNKNOWN_COMMAND);
    expect(parseChatLine('/constructor')).toBe(UNKNOWN_COMMAND);
  });
});
