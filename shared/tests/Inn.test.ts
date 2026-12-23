import { describe, expect, it } from 'vitest';
import { MAX_INN_NAME, cleanInn, innOf, innProblems, isTownLike, townNameOf } from '../src/hex/Inn';
import type { RoomInn } from '../src/hex/Inn';

describe('innProblems', () => {
  it.each([undefined, { open: true }, { open: true, name: 'The Lantern' }, { open: true, name: 'x'.repeat(MAX_INN_NAME) }])('accepts %j', raw => {
    expect(innProblems(raw)).toEqual([]);
  });

  it.each([
    [null, /object/], [true, /object/], [[], /object/], [{}, /open must be true/], [{ open: false }, /open must be true/], [{ open: 1 }, /open must be true/],
    [{ open: true, name: '  ' }, /name/], [{ open: true, name: 7 }, /name/], [{ open: true, name: 'x'.repeat(MAX_INN_NAME + 1) }, /name/],
    [{ open: true, nmae: 'x' }, /unknown field 'nmae'/],
  ])('refuses %j', (raw, message) => {
    expect(innProblems(raw).join(' ')).toMatch(message);
  });
});

it('cleanInn trims the name and leaves out one that is absent', () => {
  expect(cleanInn({ open: true, name: ' The Lantern ' })).toEqual({ open: true, name: 'The Lantern' });
  expect(Object.keys(cleanInn({ open: true }))).toEqual(['open']);
});

describe('a room as a town', () => {
  const broken = { open: false } as unknown as RoomInn;

  it('is one by its type or by its inn, never by a malformed inn', () => {
    expect(isTownLike({ type: 'town' })).toBe(true);
    expect(isTownLike({ type: 'plains', inn: { open: true } })).toBe(true);
    expect(isTownLike({ type: 'plains' })).toBe(false);
    expect(isTownLike({ type: 'plains', inn: broken })).toBe(false);
    expect(innOf({ inn: broken })).toBeUndefined();
    expect(innOf(undefined)).toBeUndefined();
  });

  it('goes by its inn\'s name, else its own', () => {
    expect(townNameOf({ name: 'Harbour', inn: { open: true, name: 'The Lantern' } })).toBe('The Lantern');
    expect(townNameOf({ name: 'Harbour', inn: { open: true } })).toBe('Harbour');
    expect(townNameOf({ name: 'Harbour' })).toBe('Harbour');
  });
});
