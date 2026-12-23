# Arenas

Teams of players sign up once, and the server fights their matches against teams of similar rating. Nobody leaves the room they are in, and nobody has to be connected. Without an arena in content nothing is worked out, saved or shown.

Code: `shared/src/systems/ArenaTypes.ts` (types, limits, validation, ratings, pairing, brackets) and `server/src/game/arena/`. `Arenas` is what `PlayerManager` talks to; behind it `ArenaBook` holds the teams, matches and file, `ArenaRounds` the rounds, `ArenaTournaments` the knockouts and `ArenaViews` what is sent.

## Content

`ArenaDefinition`, content key `arenas`, `data/arenas/arenas.json`, never seeded, at most 10.

- `teamSize` (2 to 5) is exact. Optional: `maxSameClass`, `minLevel`, `maxLevel`.
- `roundMinutes` (30 to 1440). Rounds fall on whole multiples of it since the epoch, so an hourly arena fights on the hour.
- `rules` are the guild war's fight settings (`GUILD_WAR_SETTING_INFO`) with the same defaults, for this arena alone. There is no `headStartSeconds`: an arena gives neither side one.
- `tournaments` (at most 5): a schedule as for world events, which is how long teams can enter, `maxTeams` (4, 8, 16 or 32), `roundMinutes` (5 to 60), and `rewards` of titles and badges by `toPlace` (1, 2 or 4).
- `closed` keeps teams and ratings, and stops rounds, sign-ups and new tournaments.

**Checks.** `arenaProblems` checks an entry by itself, everywhere. `ArenaContent.ts` checks prizes against the cosmetics. An unknown prize is a broken link that can be removed; a dye or companion is refused. A cosmetic that a tournament gives can't be deleted or change into a dye or companion, and an arena with a season ladder can't be deleted. Advice, which blocks nothing: a tournament whose dates have passed, and prizes of tournaments under way that a version lacks. A deploy that takes such a prize away says so in its `warnings`. A version without the key keeps the live arenas; `[]` clears them.

**A deleted arena** disappears for players at once. Its teams and ratings stay saved and come back with an arena of the same id. A round that was under way is dropped.

## Teams

- A team is a fixed set of players in one arena. It holds the rating, so a stranger can't lose anyone theirs. A player is in at most one team of each arena.
- The party's owner or a leader proposes it (`arena_propose`), with exactly `teamSize` players in the party; hired helpers don't count. Everyone else has to agree (`arena_answer`). One no takes the proposal back, and it lapses after 24 hours. A captain has one proposal in each arena. When another leader proposes the same players meanwhile, that counts as their yes.
- Two players of whom one has blocked the other can't sign up together, also when the block comes while the proposal waits. The refusal doesn't say who.
- Any player in it can withdraw the team. The same players get their old rating back when they sign up again, for 90 days.
- The captain can copy the party's places in the grid to the team (`arena_use_positions`), only while the party is exactly the team.
- A team sits out, and its card says why, while a player is suspended, on the staff, without a character, outside the levels or away for more than 7 days, or while it breaks `teamSize` or `maxSameClass`. Being away counts from when they last signed in or left (`lastActiveAt`), or from now for someone who is connected.
- When a player's account is deleted, the team ends.
- `ArenaBook.tell` lets the players who didn't do it themselves know what became of the team (`arena_team_news`): it has started, somebody said no, took it back, joined another team or withdrew it, nobody answered in time, or a player is gone.

## Rounds

`GameLoop`'s one-second tick calls `PlayerManager.tickArenas`.

1. When a round is due, `pairTeams` sorts the teams that can fight by rating and gives each the nearest one it hasn't met in its last 5 matches. A recent opponent comes only when nobody else is left; two teams that share a player never meet. With an odd number, the team that has gone longest without sitting out has no match and keeps its rating.
2. The pairings, each with a random seed, are written to disk.
3. The matches are fought one by one. Ratings start at 1000 and move by Elo with K = 32; a draw counts half. What one team gains the other loses.
4. The results are written, then each player gets a line in their log, the away recap and, if they turned it on, a notification.

**A restart** in the middle goes on with the saved pairings, and a match that has counted isn't fought again. A rename is written at once, or a restart would find a team with a player who has no account and end it. A result is saved with the round, so a crash can fight a match of the last round again with the same seed, but never count it twice. Rounds missed while the server was off are not made up: at most one is fought after the start.

**A fight** (`arenaFight.ts`) is the guild war's duel (`combat.md` → Duels). Gear, level and skills are as they are at that moment (`PlayerSession.getDuelInfo`); potions, elixirs, belt, mastery, world events and room effects are off. The seed also picks the sides. `ArenaTypes.test.ts` fights 2,000 matches between equal teams for each class and six mixed teams, and neither side may win more than 53%.

**One queue.** Arenas and the guild war share a `DuelQueue`: one fight at a time, in slices of 8 ms, with the event loop free in between. No player's own fight waits for them.

**Logs.** A team keeps its last 20 matches and the log of the last 5 (`data/arena/matches/<id>.json`, the last 400 lines). Only the players of the two teams can read one. A log keeps the names of its day after a rename, so `arena_match` says which side is the reader's (`own`).

## Tournaments

Any player of a signed-up team can enter it while entries are open. The first entry makes a run with a copy of the arena's terms and the tournament, so a deploy can't change or stop one that teams have entered. It stays in the window until it is over, with `entriesClosed` while it waits for its first round, also when the arena has closed or the tournament has moved or gone. If the moved one takes entries by then, each has its own card. Withdrawing a team takes it out while entries are open.

When entries close, the best rated `maxTeams` that can fight are drawn: the best meet last, and have no opponent in the first round when there are too few teams. Fewer than 4 call it off. A round is fought every `roundMinutes`; each match is the best of three, and the better seed goes through when it stays level, whichever side it is on. A team that can't fight loses its match. When neither can, nobody goes through (`neither`): the next opponent has no match, and a final like that has no winner and no first prize. Tournaments change no rating.

**Prizes arrive exactly once**, as in a season (`content.md` → Seasons): the bracket with what is `owed` is written first, then every prize goes through `CosmeticGrants`, then players are told, then `owed` is dropped. A crash or a failed write repeats it with the same winners. Staff and suspended players win nothing. `ContentStore.arenaPrizesInPlay` keeps a live delete from removing a prize that a run would still give.

## Season ladders

A season can have a ladder with the board `{ kind: 'arena', arenaId }`, at most one for each arena. It ranks the teams that are signed up and have fought 10 matches against 5 different teams since the ratings last started again, and every player of a winning team gets the prize.

Ratings start again at 1000 when the season starts and when it ends. `Arenas.resets` names the run that each arena's ratings belong to, so a restart never resets twice. The season's final standings are on disk before the ratings go. A season that ends in the middle of a round waits for its last match, and no new round starts until the ratings have been reset. Staff can't end a season while a round of it is being fought (409).

## Messages

`request_arenas` is answered with `arenas`: each arena with its rules, the player's team, proposals, the top 50 and their own place, and its tournaments. It holds times, never time left, and nothing about arenas is pushed in the state. `arena_propose`, `arena_answer`, `arena_withdraw`, `arena_use_positions` and `arena_enter_tournament` are answered with it too. `request_arena_match` is answered with `arena_match`. A refusal is an `error` with the code `arena_refused`. Limits are in `input-limits.md`.

A super admin's view of a player gets the two requests answered, and can't change anything.

On the ladder a player who is gone or suspended has `null` for a name. Teams with staff in them aren't listed.

## Window

`openArena` (`client/src/ui/ArenaWindow.ts`) is one window with a picker when there is more than one arena, and the tabs Team, Ladder and, when the arena has some, Tournaments. `arenaText.ts` writes the markup and `ArenaFeed` does the asking.

- **Ways in.** Settings › Arena, the leaderboard's Arena tab (`ArenaLadderPanel`: the ladder, and a button to the window) and the arena notifications. `/api/world` carries `hasArenas` only when content has an arena; without it neither the row nor the tab is there. A view of a player has no Settings, so there the leaderboard is the way in.
- **Sign-up card.** It isn't there while a proposal waits that the player made or that is for exactly the players of their party. “How a match goes” puts the arena's `rules` in words. A closed arena offers only the no.
- **Opens on** the arena that was asked for, else one that waits for an answer, else one where the player has a team.
- **Asking.** `ArenaFeed` asks when the window opens. Every 30 seconds it asks again if a time in the last answer has passed or a proposal is open, and once more after that, since a round takes a while to fight. A change shows as busy until `arenas` comes back, for at most 8 seconds. A refusal stays on screen until the next try.
- **A match** (`ArenaMatchWindow.ts`) shows how it ended, both line-ups in the 3x3 grid with the reader's team first, and the log with the combat log's filters. `DuelLog` draws the log for this window and for guild battles. There is no live playback.
- **The bracket** lists the rounds under each other on a phone, and side by side from 860px, where it scrolls sideways by itself.

## Staff

The World Manager's Arenas tab edits them and shows `GET /api/admin/arena-status`: how many teams are signed up, sitting out and waiting, the next round and the tournaments. A master reset clears teams, matches and ratings, and keeps the prizes that are still owed.
