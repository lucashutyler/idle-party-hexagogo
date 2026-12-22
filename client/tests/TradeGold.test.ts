import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerStateMessage, TradeState } from '@idle-party-rpg/shared';
import { SocialScreen } from '../src/screens/SocialScreen';
import type { GameClient } from '../src/network/GameClient';
import type { WorldCache } from '../src/network/WorldCache';

function setup(trades: TradeState[] = []) {
  document.body.innerHTML = '<div id="social"></div>';
  const listeners = new Set<() => void>();
  const state = {
    username: 'alice',
    character: { inventory: { sword: 1 }, gold: 500 },
    itemDefinitions: { sword: { id: 'sword', name: 'Sword', rarity: 'common' } },
    social: { proposedTrades: trades },
  } as unknown as ServerStateMessage;
  const client = {
    lastState: state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    onResume: () => () => {}, onServerError: () => () => {}, onReportResult: () => {}, onPlayerLocations: () => () => {},
    sendConfirmTrade: vi.fn(), sendCounterTrade: vi.fn(), sendProposeTrade: vi.fn(), sendCancelTrade: vi.fn(),
    sendGift: vi.fn(), sendGoldGift: vi.fn(),
  };
  const screen = new SocialScreen('social', client as unknown as GameClient, { getSkillContent: () => ({ skills: {} }) } as unknown as WorldCache);
  return { screen, client, state, push: () => { for (const l of listeners) l(); } };
}

const input = () => document.querySelector<HTMLInputElement>('.trade-gold-input')!;
const type = (text: string) => { input().value = text; input().dispatchEvent(new Event('input', { bubbles: true })); };
const leave = () => input().dispatchEvent(new Event('change', { bubbles: true }));
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;

function trade(over: Partial<TradeState> = {}): TradeState {
  return {
    id: 't1', status: 'countered', timestamp: 1, lastUpdatedBy: 'bob', nonce: 'n1',
    initiator: { username: 'alice', items: [], gold: 100 }, target: { username: 'bob', items: [], gold: 1234 }, ...over,
  };
}

describe('gold in the trade window', () => {
  beforeEach(() => { sessionStorage.clear(); vi.spyOn(console, 'log').mockImplementation(() => {}); });

  it('offers gold alone, never more than the player has', () => {
    const t = setup();
    t.screen.openTradeModal('bob');
    expect(button('.trade-send-btn').disabled).toBe(true);
    type('9 999x');
    expect(button('.trade-send-btn').disabled).toBe(false);
    leave();
    expect(input().value).toBe('500');
    expect(document.querySelector('.trade-item-card')!.textContent).toContain('500 gold');
    button('.trade-send-btn').click();
    expect(t.client.sendProposeTrade).toHaveBeenCalledWith('bob', [], 500);
  });

  it('keeps the field while typing, whatever is pushed', () => {
    const t = setup();
    t.screen.openTradeModal('bob');
    const field = input();
    type('4');
    t.state.character!.gold = 510;
    t.push();
    expect(input()).toBe(field);
    expect(field.value).toBe('4');
  });

  it('shows both sides\' gold and confirms exactly that', () => {
    const t = setup([trade()]);
    t.screen.openExistingTrade('t1');
    expect([...document.querySelectorAll('.trade-offer-gold')].map(el => el.textContent)).toEqual(['100 gold', '1,234 gold']);
    button('.trade-modal-confirm-btn').click();
    expect(t.client.sendConfirmTrade).toHaveBeenCalledWith('t1', 'n1', { give: 100, get: 1234 });
  });

  it('may offer the gold the trade already holds again', () => {
    const t = setup([trade()]);
    t.screen.openExistingTrade('t1');
    type('9999');
    button('.trade-send-btn').click();
    expect(t.client.sendCounterTrade).toHaveBeenCalledWith('t1', [], 600);
  });

  it('shows a first offer as sent once the server has it, and updates that trade from then on', () => {
    const t = setup();
    t.screen.openTradeModal('bob');
    type('200');
    button('.trade-send-btn').click();
    t.state.character!.gold = 300;
    (t.state.social as unknown as { proposedTrades: TradeState[] }).proposedTrades = [
      trade({ status: 'pending', lastUpdatedBy: 'alice', initiator: { username: 'alice', items: [], gold: 200 }, target: { username: 'bob', items: [] } }),
    ];
    t.push();
    expect(document.querySelector('.trade-status')!.textContent).toContain('Waiting for bob');
    expect(document.querySelector('.trade-offer-gold')!.textContent).toBe('200 gold');
    type('250');
    button('.trade-send-btn').click();
    expect(t.client.sendProposeTrade).toHaveBeenCalledTimes(1);
    expect(t.client.sendCounterTrade).toHaveBeenCalledWith('t1', [], 250);
  });

  it('sends a gift of gold on its own', () => {
    const t = setup();
    t.screen.onActivate();
    t.screen.openGiftModal('bob');
    type('70');
    button('.gift-send-btn').click();
    expect(t.client.sendGoldGift).toHaveBeenCalledWith('bob', 70);
    expect(t.client.sendGift).not.toHaveBeenCalled();
  });
});
