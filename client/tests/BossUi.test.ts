import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bossNoticeId } from '@idle-party-rpg/shared';
import type { ActiveWorldEvent, ClientBoss, ForecastResult, ServerStateMessage } from '@idle-party-rpg/shared';
import type { GameClient } from '../src/network/GameClient';
import { RoomView } from '../src/ui/RoomView';
import type { TileClickInfo } from '../src/ui/ThreeWorldMap';
import { WorldBar } from '../src/ui/WorldBar';
import { bossCard, bossCardHtml, bossLine, bossRoomId, bossTakesOver, bossTimeText, currentBosses } from '../src/ui/bossText';
import type { BossPlace } from '../src/ui/bossText';
import { timeLeftText } from '../src/ui/worldEffects';

const NOW = Date.parse('2027-01-01T12:00:00Z');
const MINUTE = 60_000;
const WARDEN: ClientBoss = {
  id: 'warden', name: 'Tide <Warden>', description: 'It rises.', tileId: 'r1', roomName: 'Gull Point', startsAt: NOW - MINUTE, endsAt: NOW + 24 * MINUTE,
};
const HERE: BossPlace = { here: true, travelling: false, leads: true, inDungeon: false };
const AWAY = { ...HERE, here: false };
const MOON: ActiveWorldEvent = { id: 'moon', name: 'Moon', description: 'Red.', modifiers: { dropPercent: 100 }, startsAt: NOW, endsAt: NOW + MINUTE * 60 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('where a notification leads', () => {
  it('goes to its room, or the room of the boss a push was about', () => {
    expect(bossRoomId({ roomId: 'r9' }, null)).toBe('r9');
    expect(bossRoomId({ noticeId: bossNoticeId(WARDEN) }, { bosses: [{ ...WARDEN, id: 'other', tileId: 'r2' }, WARDEN] })).toBe('r1');
    expect(bossRoomId({ noticeId: bossNoticeId({ ...WARDEN, startsAt: 1 }) }, { bosses: [WARDEN] })).toBeUndefined();
    expect(bossRoomId({ noticeId: 'x' }, {})).toBeUndefined();
    const again = NOW + 30 * MINUTE;
    expect(bossRoomId({ noticeId: bossNoticeId({ id: 'warden', startsAt: again }) }, { bosses: [{ ...WARDEN, nextAt: again }] })).toBe('r1');
  });
});

describe('what the card says', () => {
  const says = (changes: Partial<ClientBoss>, place: BossPlace = HERE) => bossCard({ ...WARDEN, ...changes }, place, NOW);

  it('counts down to the start, then to the end', () => {
    expect(bossTimeText({ startsAt: NOW + 8 * MINUTE, endsAt: NOW + 60 * MINUTE }, NOW)).toBe('rises in 8 min');
    expect(bossTimeText(WARDEN, NOW)).toBe('24 min left');
    expect(bossLine(WARDEN, NOW)).toBe('👹 Tide <Warden> · 24 min left');
    expect(bossLine({ ...WARDEN, icon: '🌊', paid: true }, NOW)).toBe('🌊 Tide <Warden> · you\'ve had your reward');
    expect(currentBosses({ bosses: [WARDEN] }, NOW + 24 * MINUTE)).toEqual([]);
  });

  it.each<[string, Partial<ClientBoss>, BossPlace, string, boolean]>([
    ['announced, there', { startsAt: NOW + MINUTE }, HERE, 'Stay in this room', false],
    ['announced, elsewhere', { startsAt: NOW + MINUTE }, AWAY, 'Be in this room when it rises', false],
    ['announced, in a dungeon there', { startsAt: NOW + MINUTE }, { ...HERE, inDungeon: true }, 'once it is up and the dungeon is over', false],
    ['up, there', {}, HERE, 'Your party fights it next.', false],
    ['up, elsewhere', {}, AWAY, 'Come here to fight it', false],
    ['walking through', {}, { ...HERE, travelling: true }, 'only if it stops here', false],
    ['in a dungeon', { stoodDown: true }, { ...HERE, inDungeon: true }, 'after the dungeon', false],
    ['fighting', { fighting: true }, HERE, 'is fighting it now', false],
    ['lost, leading', { stoodDown: true }, HERE, 'usual monsters', true],
    ['lost, following', { stoodDown: true }, { ...HERE, leads: false }, 'Only its owner or a leader', false],
    ['lost, elsewhere', { stoodDown: true }, AWAY, 'Come back here to try again', false],
    ['helping', { paid: true, fighting: true }, HERE, 'for someone who hasn\'t', false],
    ['paid, a friend lost', { paid: true, stoodDown: true }, HERE, 'had your reward', true],
  ])('%s', (_, changes, place, text, retry) => {
    const card = says(changes, place);
    expect(card.status).toContain(text);
    expect(card.retry).toBe(retry);
  });

  it('says when it rises again, once the player is paid', () => {
    expect(says({ paid: true }).status).toBe('You\'ve had your reward this time.');
    expect(says({ paid: true, nextAt: NOW + 24 * 60 * MINUTE }).status).toMatch(/It rises again .*Jan.*\d:00/);
  });

  it('knows when the room\'s usual monsters are not what comes next', () => {
    const next = (changes: Partial<ClientBoss>) => bossTakesOver({ ...WARDEN, ...changes }, NOW);
    expect([next({}), next({ paid: true, fighting: true })]).toEqual([true, true]);
    expect([next({ startsAt: NOW + 1 }), next({ paid: true }), next({ stoodDown: true })]).toEqual([false, false, false]);
  });

  it('escapes what an author wrote', () => {
    const el = document.createElement('div');
    el.innerHTML = bossCardHtml(says({ stoodDown: true, description: '<i>x</i>' }));
    expect(el.querySelector('i')).toBeNull();
    expect(el.querySelector('.boss-card-title')!.textContent).toBe('👹 Tide <Warden>');
    expect(el.querySelector('.boss-card-retry')!.textContent).toBe('Fight it again');
  });
});

it('never says that 0 minutes are left', () => {
  expect(timeLeftText(1)).toBe('1 min');
});

describe('the bar on Battle', () => {
  const cache = { getTileOn: () => undefined, getTileTypeDef: () => undefined };
  function mount(first: Partial<ServerStateMessage>) {
    const root = document.body.appendChild(document.createElement('div'));
    let push: (state: ServerStateMessage) => void = () => {};
    const client = {
      lastState: first as ServerStateMessage,
      subscribe(cb: typeof push) { push = (state) => { client.lastState = state; cb(state); }; cb(client.lastState); },
    };
    const showRoom = vi.fn();
    new WorldBar(root, client as unknown as GameClient, cache, showRoom);
    return { root, showRoom, push: (state: Partial<ServerStateMessage>) => push(state as ServerStateMessage), chip: () => root.querySelector<HTMLElement>('.boss-bar') };
  }

  it('is there only for a boss that can still pay the player, and counts down without a push', () => {
    const { root, push, chip } = mount({});
    expect(root.hidden).toBe(true);
    push({ bosses: [WARDEN] });
    expect(root.hidden).toBe(false);
    expect(chip()!.textContent).toBe('👹 Tide <Warden>24 min left · Gull PointShow on the map');
    vi.advanceTimersByTime(4 * MINUTE);
    expect(chip()!.textContent).toContain('20 min left');
    push({ bosses: [{ ...WARDEN, paid: true }] });
    expect(root.hidden).toBe(true);
    push({ bosses: [WARDEN] });
    vi.advanceTimersByTime(21 * MINUTE);
    expect(root.hidden).toBe(true);
  });

  it('says that the party lost, and who can try again', () => {
    const lost = { ...WARDEN, stoodDown: true as const };
    const party = (role: string) => ({ username: 'me', social: { party: { members: [{ username: 'me', role }] } } }) as unknown as Partial<ServerStateMessage>;
    const { push, chip } = mount({ bosses: [lost], ...party('leader') });
    const detail = () => chip()!.querySelector('.world-bar-detail')!.textContent;
    expect(detail()).toBe('Lost · tap to try again · 24 min left · Gull Point');
    push({ bosses: [lost], ...party('member') });
    expect(detail()).toBe('Lost · 24 min left · Gull Point');
    push({ bosses: [lost, { ...WARDEN, id: 'b' }], ...party('owner') });
    expect(detail()).toBe('Lost · 24 min left · +1 more · Gull Point');
    chip()!.click();
    expect(document.querySelector('.confirm-list-detail')!.textContent).toBe('Lost · 24 min left');
  });

  it('opens the room of the only boss, and lists several', () => {
    const { push, chip, showRoom } = mount({ bosses: [WARDEN] });
    chip()!.click();
    expect(showRoom).toHaveBeenCalledWith('r1');
    push({ bosses: [WARDEN, { ...WARDEN, id: 'b', name: 'Moth', tileId: 'r2', roomName: 'Lamp Row', startsAt: NOW + MINUTE }] });
    expect(chip()!.textContent).toContain('+1 more');
    chip()!.click();
    const dialog = document.querySelector('.confirm-dialog')!;
    expect(dialog.textContent).toContain('rises in 1 min');
    dialog.querySelectorAll<HTMLElement>('.boss-list-show')[1].click();
    expect(showRoom).toHaveBeenLastCalledWith('r2');
    expect(document.querySelector('.confirm-dialog')).toBeNull();
  });

  it('sits beside a world event, and each opens its own', () => {
    const { root, showRoom } = mount({ bosses: [WARDEN], worldEvents: [MOON] });
    const [event, boss] = root.querySelectorAll<HTMLElement>('button');
    event.click();
    expect(document.querySelector('.confirm-dialog')!.textContent).toContain('What changes your fights');
    expect(showRoom).not.toHaveBeenCalled();
    boss.click();
    expect(showRoom).toHaveBeenCalledTimes(1);
  });
});

describe('the room card', () => {
  const info = { mapId: 'm', tileId: 'r1', col: 0, row: 0, zoneName: 'Z', zoneId: 'z', roomName: 'Gull Point', isTraversable: true, isUnlocked: true, isCurrentTile: true, playersHere: [], partyMemberUsernames: [] } as unknown as TileClickInfo;
  const slot = () => document.querySelector<HTMLElement>('.room-view-boss');

  it('shows the boss, offers another try, and follows it while open', () => {
    const view = new RoomView(document.body, () => {});
    view.roomId = 'r1';
    view.onChallengeBoss = vi.fn();
    view.boss = bossCard({ ...WARDEN, stoodDown: true }, HERE, NOW);
    view.show(info);
    const retry = slot()!.querySelector<HTMLElement>('.boss-card-retry')!;
    retry.focus();
    retry.click();
    expect(view.onChallengeBoss).toHaveBeenCalledTimes(1);
    view.updateBoss('another', null);
    expect(slot()!.hidden).toBe(false);
    view.updateBoss('r1', bossCard(WARDEN, HERE, NOW));
    expect(slot()!.textContent).toContain('Your party fights it next.');
    expect(document.activeElement).toBe(document.querySelector('.room-view-close'));
    view.updateBoss('r1', null);
    expect(slot()!.hidden).toBe(true);
  });

  it('marks the forecast as the usual monsters\' while a boss is shown', () => {
    const forecast = { key: 'k', partyKey: 'p', sims: 200, wins: 200, losses: 0, stalemates: 0, winPct: 100, ci: [98, 100], medianMs: 12_000, p90Ms: null, atMs: 0, killEtaMs: null, reasons: [] } as unknown as ForecastResult;
    const view = new RoomView(document.body, () => {}, undefined, undefined, () => ({ result: forecast, autoRetreat: 0 }));
    const text = () => document.querySelector('.room-view-forecast-text')!.textContent;
    view.roomId = 'r1';
    view.forecastTileId = 'r1';
    view.boss = bossCard({ ...WARDEN, stoodDown: true }, HERE, NOW);
    view.show(info);
    expect(text()).toMatch(/^Usual monsters: wins every fight/);
    view.updateBoss('r1', null);
    expect(text()).toMatch(/^Wins every fight/);
  });

  it('shows nothing about a room that isn\'t found', () => {
    const view = new RoomView(document.body, () => {});
    view.boss = bossCard(WARDEN, AWAY, NOW);
    view.show({ ...info, isCurrentTile: false, isUnlocked: false });
    expect(document.body.textContent).not.toContain('Warden');
  });
});
