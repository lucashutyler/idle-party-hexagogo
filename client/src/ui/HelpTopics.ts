import { ARENA_PROPOSAL_HOURS, SEASON_GUILD_MEMBER_DAYS } from '@idle-party-rpg/shared';
import { escapeHtml } from './ItemIcon';

export interface HelpTopic {
  id: string;
  title: string;
  body: readonly string[];
}

/** How the game works, not what the world holds: nothing here may name content. See docs/architecture/client.md → Help. */
export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: 'basics',
    title: 'How the game works',
    body: [
      'Your hero fights on their own, day and night, whether you are signed in or not.',
      'You decide where they fight, what they wear, which skills they use and who they travel with.',
      'When you come back, a summary shows what happened while you were away. Tap your portrait for Settings, Help and the Codex.',
    ],
  },
  {
    id: 'fights',
    title: 'Fights',
    body: [
      'Every room has monsters, and your party fights them again and again. A win pays XP and gold, and sometimes items.',
      'Lose a fight in the open world and your party tries again after a short pause.',
      'Run, on the Battle screen, leaves a fight. Auto-retreat, in Settings under Player Options, leaves fights your party is likely to lose.',
    ],
  },
  {
    id: 'map',
    title: 'Moving around',
    body: [
      'Open the Map, tap a room, then Go. Your party walks there between fights.',
      'Winning a fight uncovers the rooms next to it.',
      'A padlock means a room needs a level, an item or a finished quest. Tap it to see which.',
    ],
  },
  {
    id: 'keyboard',
    title: 'The Map on a keyboard',
    body: [
      'Tab to the map, then use the arrow keys to go from room to room. Enter opens the room you are on.',
      'Shift with an arrow key pans. Plus and minus zoom, and Home goes back to your party.',
    ],
  },
  {
    id: 'quests',
    title: 'Quests',
    body: [
      'People in rooms hand out quests. Walk to their room, tap it on the Map and choose Talk.',
      'Steps finish on their own, even while you are away. Turning a quest in is up to you: go back to someone who offers it.',
      'Gold marks the main story. The line under the Battle header shows your next main-story step, and the Quest Log lists every quest you have taken.',
    ],
  },
  {
    id: 'levels',
    title: 'Levels and XP',
    body: [
      'XP comes from fights and quests. Hero, then Stats, shows how fast you are earning it and how long the next level will take.',
      'At some points in the main story your XP pauses at a level until you turn in one quest. The Battle screen and the Quest Log say which. You can do that quest early, before you reach the level.',
    ],
  },
  {
    id: 'hero',
    title: 'Gear and skills',
    body: [
      'Hero, then Gear: tap an item in your bag and choose Equip, or tap an empty slot to see what fits. If rarity colours are hard to tell apart, change Colours in Settings under Player Options.',
      'Hero, then Skills: new skills unlock as you level. Put them in your slots and set the order your hero uses them in.',
      'Loadouts, on both of those screens, save your gear and skills as a set you can switch to in two taps.',
    ],
  },
  {
    id: 'gold',
    title: 'Selling and shops',
    body: [
      'Hero, then Gear: tap an item in your bag and choose Sell. It works in any room, and the button shows what you get, which can be less than the item\'s value.',
      'Some shops pay more than you get elsewhere. When one does, the Sell tab in its window says so.',
    ],
  },
  {
    id: 'looks',
    title: 'How you look',
    body: [
      'Dyes, companions, titles and badges change how others see you and nothing else: they make nobody stronger. Where there are any, Hero, then Stats, has a Look button. Tap one to wear it, or None to take it off.',
      'A dye colours your portrait and a companion sits on its corner. A title and a badge go with your name. Tap a player and choose View Player to see what they wear.',
      'Some shops sell dyes and companions for gold, under Looks. They are yours to keep and can\'t be sold or traded. Titles and badges have to be earned.',
    ],
  },
  {
    id: 'dice',
    title: 'Dice tables',
    body: [
      'Where a shop has a dice table, its window has a Dice tab. Pick a stake, then bet on whether two dice add up to under 7, exactly 7 or over 7. Of the 36 rolls, 15 are under 7, 6 are exactly 7 and 15 are over 7.',
      'You will lose gold in the long run: every table keeps some of what is staked. The tab shows how much, what a win gives you and how much you can still stake that day.',
      'It uses game gold and nothing else. There are no prizes, and gold can\'t be bought or turned into real money.',
    ],
  },
  {
    id: 'set-looks',
    title: 'Item set looks',
    body: [
      'Where an item set has a look, wearing enough of its pieces puts an effect such as a glow or sparks around your portrait in battle. It makes nobody stronger. Tap a piece to see what its set gives.',
      'Settings, then Player Options, then Gear effects turns these effects off on your device.',
    ],
  },
  {
    id: 'emotes',
    title: 'Emotes and victory poses',
    body: [
      'Where there are emotes, a waving hand opens them: in chat, while the message box is set to Room, and on the card of the room you are in. Everyone in the room gets a line in chat and sees a bubble by your name.',
      'Everyone in the party still standing does a victory pose after a win. Where there are poses to pick from, Hero, then Stats, then Look has them. A change shows from your next fight.',
      'Settings, then Player Options, then Emotes and poses turns the bubbles and moves off on your device. The lines in chat stay.',
    ],
  },
  {
    id: 'market',
    title: 'The Market',
    body: [
      'Hero, then Gear, then Market: buy items from other players and sell your own, from any room. You name the price, and buyers don\'t see who is selling.',
      'What you list leaves your bags. When it sells you get the gold, less the Market\'s fee, even while you are away. Before you list something, the window shows what you will get.',
      'What doesn\'t sell in time comes back to you, and so does anything you take down. If it doesn\'t fit in your bags, it waits in your mailbox.',
    ],
  },
  {
    id: 'party',
    title: 'Parties',
    body: [
      'Every class is far stronger with others. The Party screen lets you invite players, join them and choose where everyone stands.',
      'Monsters go for the front row first, so put your toughest heroes there.',
      'Nobody around? Some shops hire out fighters to fill the gaps.',
    ],
  },
  {
    id: 'inns',
    title: 'Inns',
    body: [
      'A bed on the Map marks an inn. Stand in its room and choose Inn for the notice board, which every inn shares.',
      'Put up a notice to say what you are looking for. It stays for 3 days, also while you are away, and players at any inn can invite you or ask to join your party.',
      'You can also stay at an inn. Return to town and town portals then bring you there.',
    ],
  },
  {
    id: 'homes',
    title: 'Homes',
    body: [
      'A house on the Map marks a room with homes. Stand there and choose Homes to move into one, or to visit a friend who lives there. You can have one home at a time.',
      'Tap a piece of furniture and then the square to put it on. You can rearrange your home from any room: Hero, then Stats, then Home.',
      'You choose who may come in. Your party fights on while you look around, and a home makes nobody stronger.',
    ],
  },
  {
    id: 'worlds',
    title: 'Other worlds',
    body: [
      'A globe on the Map marks a world gate. Stand in its room and choose World gate to visit another world and play with the people there. You travel alone: level, gear, gold and crafting come with you, both ways. Party, hires, quests, friends, guild and mail stay behind.',
      'As a guest you can\'t trade, send gifts or join a guild, and what you earn doesn\'t count for your own guild or season. Places that need standing with a faction may be shut to you. Guild chat at home isn\'t kept for you meanwhile, but gifts are.',
      'Choose Return at the top of the screen to go back. After 7 days without playing you are sent back with everything you have.',
    ],
  },
  {
    id: 'guilds',
    title: 'Guilds',
    body: [
      'A guild is a bigger group that lasts, with its own chat, shared bank and planned events. Find one or start one under Guild, on the Party screen.',
      'Where guilds have levels, members earn XP for theirs when they win fights and clear dungeons, up to a limit each day. Your own XP stays yours.',
      'New levels can bring points, which the leader spends on perks such as more room in the bank. Perks make nobody stronger in a fight.',
    ],
  },
  {
    id: 'guild-halls',
    title: 'Guild halls',
    body: [
      'Some worlds have a guild hall: one place on the map where every guild has a room of its own. Which hall your party enters depends on the guild of the party\'s owner, and an allied guild can visit. Fights in there are training and pay nothing, so don\'t leave your party in it.',
      'Guild hall in the Guild panel shows the way once you have found one. Where a perk gives the hall a new look, the leader picks it under Manage guild.',
      'Some halls can have a floor with furniture on it. Members whose rank allows it lay the floor there with gold from the guild bank, and place furniture that is in the bank. Everyone in the hall can choose Look around.',
    ],
  },
  {
    id: 'alliances',
    title: 'Guild alliances',
    body: [
      'Two guilds can form an alliance and share a chat channel. The leader offers one under Manage guild, and the other guild\'s leader answers. A guild has one alliance at a time, and either leader can end it at once.',
      'In chat, pick Guild or Alliance beside the message box. Members of both guilds can read alliance chat; only your own guild reads guild chat. A mute in guild chat covers alliance chat too.',
      'Nothing else is shared. In worlds with guild rooms, an alliance has no effect on them: allies can still attack each other\'s.',
    ],
  },
  {
    id: 'bosses',
    title: 'Timed bosses',
    body: [
      'In some worlds a boss takes over a room for a while, at set times. When you have found its room, the Battle screen shows how long it has left, and the Map marks the room. Tap either to see more.',
      'Be in its room and your party fights it instead of the usual monsters. Every party fights a boss of its own, so nobody can take it from you. It pays each player once each time it rises. After that you can still help others beat it, for no pay.',
      'If your party loses or runs, it goes back to the usual monsters. The party\'s owner or a leader can open the room on the Map and choose Fight it again.',
    ],
  },
  {
    id: 'factions',
    title: 'Factions',
    body: [
      'Some worlds have factions, groups with an opinion of you. Quests and fights change your standing with them, and helping one can cost you with its rivals. Hero gets a Factions tab once one of them has heard of you.',
      'The tab shows your rank, how far the next one is and what it opens: quests, things in shops or a title. A padlock in a shop means it wants a higher rank first. If your standing falls, what a rank opened shuts again, but a title is yours for good.',
      'In a party everyone gets the full amount. Fights only move your standing within limits, and quests can take it past them.',
    ],
  },
  {
    id: 'seasons',
    title: 'Seasons',
    body: [
      'Where a world has seasons, the Leaderboard has a Season tab: ladders that start afresh for everyone and run until a set day. On an XP ladder you stay on the first one you earn XP on, even when you gain levels.',
      `When it ends, the top places win titles and badges. They arrive by themselves, even while you are away. If a guild wins, each member who joined at least ${SEASON_GUILD_MEMBER_DAYS} days before the end gets the prize.`,
      'Only the ladders start again, arena ratings among them. Your levels, gear, gold and quests stay as they are.',
    ],
  },
  {
    id: 'arenas',
    title: 'Arenas',
    body: [
      `Where a world has arenas, Settings has an Arena row and the Leaderboard an Arena tab. A party of the right size signs up as a team, once everyone in it has agreed within ${ARENA_PROPOSAL_HOURS} hours. Hired fighters can\'t join.`,
      'The server then fights your matches against teams of similar rating, also while you are away. You fight as you are at that moment, without potions, and stay in your room. You lose nothing but rating.',
      'Arena, then Team, has your latest matches with their logs. Anyone in the team can withdraw it. Some arenas have tournaments, which can give titles and badges.',
    ],
  },
  {
    id: 'dungeons',
    title: 'Dungeons',
    body: [
      'A key on the Map marks a dungeon entrance. Inside, your party fights floor after floor.',
      'One lost fight ends the run, and the next visit starts from the first floor. A first clear can pay a bonus.',
    ],
  },
  {
    id: 'roguelike-dungeons',
    title: 'Dungeons that change every run',
    body: [
      'Some dungeons draw new floors each time, and some floors have a twist that changes the fight. After each floor your party picks a boon: a bonus for the whole party or for one class, which lasts until the run ends.',
      'Everyone votes. The most votes win, and a tie goes to the party owner\'s vote. You have 20 seconds, and less once everyone here has chosen. Away from the game, the choice is made for you.',
      'XP is yours at once. Coins and items go into your pot, and they are yours when your party clears the last floor. A defeat, leaving or losing a party member ends the run, and the pot goes with it. Tap the line under the Battle header to see your pot and boons.',
    ],
  },
  {
    id: 'combat-scrolls',
    title: 'Combat scrolls',
    body: [
      'Some worlds have scrolls you read yourself in the middle of a fight. One kind makes a charging skill ready at once; the other ends the worst poison or bleed.',
      'They work in dungeons and against bosses. While you carry one, the Battle screen shows a Scroll button beside your skills. Tap it, then pick who it helps: you, a party member or a hired fighter.',
      'The fight doesn\'t wait while you choose. You can use one scroll in each fight, and one that couldn\'t work stays in your bags.',
    ],
  },
  {
    id: 'dungeon-groups',
    title: 'Finding a dungeon group',
    body: [
      'No group for a dungeon? Choose Find a group at its entrance, or Find a dungeon group on the Party screen, and pick up to three you have found. You keep fighting while you wait, but keep the game open: you lose your place a minute after you leave it.',
      'When there is a group, you have 45 seconds to accept. Then everyone walks to the entrance, and hired fighters leave to make room. Saying no, or leaving the group, means a wait before you can look again.',
      'Everyone has to be there. The run starts once all of you have pressed Ready with the game on screen.',
    ],
  },
  {
    id: 'craft',
    title: 'Crafting',
    body: [
      'The Craft screen turns materials from fights into items. Jobs wait in a queue and finish on their own. A recipe that says "Start it in" needs you in that kind of room when you queue it; after that you can go anywhere. A teleport rune asks which room it should lead to.',
      'Each class also works on gear: upgrades, sockets, gems and enchants. Work can fail; a failure uses up the materials, never the gear.',
      'For work your class can\'t do, ask a party member, friend or guildmate under Commissions, or pay a town artisan.',
    ],
  },
  {
    id: 'codex',
    title: 'The Codex',
    body: [
      'Settings, then Codex, keeps a record of every monster, item, room and shop you have found, and what you have learned about each.',
    ],
  },
];

/** Topics for this world: dice are only mentioned where a shop has a table, inns and homes once the player has found one, guild halls where there is one, and other worlds where a gate leads to some. */
export function helpTopics(hasDice: boolean, hasInn: boolean, hasHomes: boolean, hasWorldGate: boolean, hasGuildHall: boolean): readonly HelpTopic[] {
  return HELP_TOPICS.filter(({ id }) => (id !== 'dice' || hasDice) && (id !== 'inns' || hasInn) && (id !== 'homes' || hasHomes) && (id !== 'worlds' || hasWorldGate) && (id !== 'guild-halls' || hasGuildHall));
}

/** One closed-by-default section per topic; the first starts open. */
export function helpHtml(topics: readonly HelpTopic[] = HELP_TOPICS): string {
  const sections = topics.map((topic, index) => `
    <details class="help-topic" name="help-topic" data-topic="${escapeHtml(topic.id)}"${index === 0 ? ' open' : ''}>
      <summary class="help-topic-title">${escapeHtml(topic.title)}</summary>
      <div class="help-topic-body">${topic.body.map(line => `<p>${escapeHtml(line)}</p>`).join('')}</div>
    </details>
  `).join('');
  return `<div class="help-list">${sections}</div>`;
}
