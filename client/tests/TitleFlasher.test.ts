import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationEntry } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { setReducedMotionOverride } from '../src/ui/motion';
import { flashTitle, TITLE_FLASH_MS, TitleFlasher } from '../src/ui/TitleFlasher';

const PAGE = 'Idle Party RPG';
const dm = { eventKey: 'dm_received', title: 'Message from Bob', body: 'the secret plan' } as NotificationEntry;

describe('TitleFlasher', () => {
  let hidden: boolean;
  let deliver: (entry: NotificationEntry) => void;
  let unsubscribed: boolean;
  let flasher: TitleFlasher;

  beforeEach(() => {
    vi.useFakeTimers();
    setReducedMotionOverride(false);
    document.title = PAGE;
    hidden = true;
    unsubscribed = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    flasher = new TitleFlasher({
      onNotification: (l: typeof deliver) => { deliver = l; return () => { unsubscribed = true; }; },
    } as unknown as GameClient);
  });
  afterEach(() => {
    flasher.destroy();
    setReducedMotionOverride(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('swaps between the news and a count while the tab is hidden', () => {
    deliver(dm);
    expect(document.title).toBe('Message from Bob');
    vi.advanceTimersByTime(TITLE_FLASH_MS);
    expect(document.title).toBe(`(1) ${PAGE}`);
    vi.advanceTimersByTime(TITLE_FLASH_MS);
    expect(document.title).toBe('Message from Bob');
    deliver({ ...dm, eventKey: 'party_invite_received', title: 'Party invite' });
    expect(document.title).toBe('Party invite received');
    vi.advanceTimersByTime(TITLE_FLASH_MS);
    expect(document.title).toBe(`(2) ${PAGE}`);
  });

  it('puts the title back on return, and counts afresh next time', () => {
    deliver(dm);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(document.title).toBe(PAGE);
    vi.advanceTimersByTime(TITLE_FLASH_MS * 3);
    expect(document.title).toBe(PAGE);
    hidden = true;
    deliver(dm);
    window.dispatchEvent(new Event('focus'));
    expect(document.title).toBe(PAGE);
    deliver(dm);
    vi.advanceTimersByTime(TITLE_FLASH_MS);
    expect(document.title).toBe(`(1) ${PAGE}`);
  });

  it('leaves the title alone while the tab is showing', () => {
    hidden = false;
    deliver(dm);
    vi.advanceTimersByTime(TITLE_FLASH_MS);
    expect(document.title).toBe(PAGE);
  });

  it('shows a still count under reduced motion', () => {
    setReducedMotionOverride(true);
    deliver(dm);
    expect(document.title).toBe(`(1) ${PAGE}`);
    vi.advanceTimersByTime(TITLE_FLASH_MS);
    expect(document.title).toBe(`(1) ${PAGE}`);
  });

  it('restores the title and lets go when destroyed', () => {
    deliver(dm);
    flasher.destroy();
    expect(document.title).toBe(PAGE);
    expect(unsubscribed).toBe(true);
  });

  it('names an event by its label rather than a bare "Party"', () => {
    expect(flashTitle({ eventKey: 'party_kicked', title: 'Party' })).toBe('Removed from party');
    expect(flashTitle({ eventKey: 'from_a_newer_server', title: 'News' })).toBe('News');
  });
});
