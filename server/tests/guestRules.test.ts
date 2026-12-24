import { describe, expect, it } from 'vitest';
import { mentionsName } from '@idle-party-rpg/shared';
import { clientMessageProblem } from '../src/ws/clientMessageSchemas.js';
import { GUEST_RULES, guestRefusalFor } from '../src/worlds/guestRules.js';

const answers = (...types: string[]) => types.map(type => guestRefusalFor({ type }, 'Eastwatch'));

describe('what a guest from another world may do', () => {
  it('has a rule for exactly the messages the server knows', () => {
    for (const type of Object.keys(GUEST_RULES)) expect(clientMessageProblem({ type }) ?? '', type).not.toMatch(/unknown/i);
  });

  it('lets them play, party up and talk', () => {
    expect(answers('move', 'equip_item', 'shop_buy', 'craft_queue', 'invite_party', 'accept_gift', 'leave_visit', 'request_worlds', 'view_player', 'report_player')).toEqual(Array(10).fill(undefined));
    expect(guestRefusalFor({ type: 'send_chat', channelType: 'global' }, 'Eastwatch')).toBeUndefined();
  });

  it('says why not, with the name of their home', () => {
    expect(answers('accept_quest', 'send_gift', 'market_buy', 'visit_world', 'set_class')).toEqual([
      'Quests wait for you in Eastwatch.', 'Guests can\'t trade or send gifts.', 'The Market is only for players of this world.', 'Return to Eastwatch first.', 'Your class is set in Eastwatch.',
    ]);
    for (const channelType of ['guild', 'alliance']) expect(guestRefusalFor({ type: 'send_chat', channelType }, 'Eastwatch')).toBe('Guild business waits for you in Eastwatch.');
  });

  it('says nothing to what the page sends by itself', () => {
    expect(answers('quest_screen_opened')).toEqual([null]);
  });
});

describe('a guest\'s name in chat', () => {
  it('mentions the guest and not the player it begins with', () => {
    expect(mentionsName('hello @Ann.east!', 'Ann')).toBe(false);
    expect(mentionsName('hello @Ann.east!', 'Ann.east')).toBe(true);
    expect(mentionsName('hello @Ann. East is there', 'Ann')).toBe(true);
    expect(mentionsName('x.@Ann', 'Ann')).toBe(true);
  });
});
