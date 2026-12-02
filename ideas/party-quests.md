# Party quests: when a friend isn't there to turn in

**Status:** design challenge, nothing decided. Written 2026-12-02 from the code as of PR 449.

> I can't see what quests my party members are working on. I don't want to encourage doing all the work for my friends, since that wouldn't make them play, but in an idle game there will be times when they aren't around to turn in quests they've completed. I want them to complete their quests, but I don't want them to slow down the party. More social interaction is great, but not at the cost of a bad game experience.

---

## 1. The problem

### How quests work today

- **Quests belong to one player.** Each `PlayerSession` owns a `QuestSystem` (`server/src/game/QuestSystem.ts`). Only the player's own socket can send `accept_quest` or `turn_in_quest`.
- **Kill and visit progress is already shared.** `PartyBattleManager.payVictory` runs `applyKill` for every monster in a won fight on every human in that fight, online or offline. `onMove` and `afterDoorCrossing` run `applyVisit` for every member. The catch is that this only counts for members who have **already accepted** the quest. Nothing pools progress between members.
- **`party_shared` pools nothing.** The `QuestScope` comment in `shared/src/systems/QuestTypes.ts` says "any member's action credits the party". In the code, scope only decides whether `canAcceptQuest` lets you accept while in a party. The comment is stale.
- **Collect items go to one member at random.** Each drop goes to a single share in `payVictory`, and a share that lands on a hire is thrown away.
- **Accepting and turning in happen where the party stands.** `handleAcceptQuest` and `handleTurnInQuest` (`PlayerSession.ts`) need the *party's* current room to hold an NPC that lists the quest. That list both offers the quest and takes it back. There is no auto turn-in and no remote turn-in.
- **"Ready" is a parking spot.** A ready quest gets no further progress and never expires. Rewards are flat, so waiting costs nothing except three things: a weekly quest's 7-day clock (it starts at turn-in), the unbanked XP (which may keep a level gate shut), and the next step of the chain.
- **Only owners and leaders move the party.** On Autorun the party spends 1 second in each room (`AUTO_RUN_ROOM_MS`), so even an online member passing their NPC gets a one-second window to turn in.
- **Nobody sees anyone else's quests.** `GamePartyMember` carries name, role, grid square, level and class. The map's `?`/`!` markers, the story beacons, the battle tracker and the Quest Log read only the viewer's own quests. The lock card (`describeLock`) is the one exception: it ticks or crosses each member for each gate quest and shows their next step. Because other members' turn-ins never reach the viewer's state, the client re-asks every 10 s.
- **Quest gates need every member.** `validateRoomEntry` requires every member, offline ones included, to have turned in each required quest. Being carried while away is a stated feature, and auto-removing absent members was left out (`social.md` → Locked rooms). The lock card offers "Remove {name} from the party".
- **Telling the player.** A ready quest writes a journal line and an away moment, and the recap lists "Ready to turn in". The notification framework has a `quest` category with no events registered.

**The gap isn't progress.** It's the two moments that need the player and the place together: accepting and turning in. And nobody else can see those moments coming.

### Where it goes wrong

1. **The NPC is behind us.** A newcomer's quest went ready overnight while the party moved on two maps. When they log in, the recap tells them where to go, but as a plain member they can't move the party. They can ask everyone to go back, leave the party, or wait.
2. **Passing through doesn't count.** On Autorun the party spends one second in the NPC's room. An offline member gets no window at all.
3. **The story door.** A door needs a `Progress:` quest. Two members have turned it in; the third has it ready but is asleep. The leader can wait hours, take a detour, or remove them. Removal is the worst social outcome, and it lands on the player least able to avoid it.
4. **The accept gap.** A member was offline when the party stood at a quest giver, so they never accepted the quest. The party kills the 15 wolves anyway, and their count stays at 0.
5. **The blind leader.** Nothing tells the leader that a party mate's quest is ready at the inn they are walking past.
6. **Drift.** Five members are on five different story steps, each with a different NPC. Whoever leads moves for themselves.

### The tension

If the party does the work *for* the absent member, through auto turn-in or by carrying them through story doors, that member becomes a passenger. They come back higher level, in a region whose story they skipped. If nothing changes, joining a party costs quest freedom: a solo player can walk to any NPC, and a party member can't. That breaks **weak solo, strong together** in the one system where joining a friend should obviously help.

---

## 2. Goals and constraints

1. **Partying never costs quest progress.** A party should beat going solo for quests too.
2. **The owner of a character makes its choices and sees its story.** Friends may bring you to the door, but they don't read your letters for you (one character per player).
3. **An absent member never holds the party for long, and is never punished for being away** (always running).
4. **Social contact is an invitation, not a chore.** A nudge that gives a reason to log in is good. A rule that only works if friends line up their schedules is bad.
5. **New players first.** The invited friend is usually the member who is offline, behind and lower level. Judge each option by what it does for their first three days.
6. **Places matter.** NPCs live in rooms, and the world shouldn't turn into a menu.
7. **Content-agnostic.** Servers hold different quests. With no `Progress:` quests on a server, the main-story parts do nothing.

---

## 3. Options

**A. Party quest board (visibility).** Party mates' quest summaries are sent to everyone: how many are ready, which NPCs take them, and each mate's first story step (from their `questGuide`). They show in Party › Members ("2 ready to turn in · Next: talk to the Warden"), as a small pip on the map NPCs that matter to a mate, and in the room panel ("Rowan has a quest to turn in here").
- **+** Cheap and respects ownership. A detour becomes a choice the leader can see. Fixes 5 and helps 3 and 6.
- **−** Does nothing for an offline member by itself.
- **Edge cases:** spoilers (reuse `isSpoilerQuest`); privacy (counts and NPC names only, or an opt-out); a summary small enough to push.

**B. Offer to the party.** When one member accepts a quest, party mates in the room who could take it get it offered. Online mates get one tap. Offline mates get it pencilled in as "Offered by {name}": it earns credit, and they choose Keep or Drop when they return.
- **+** Closes the accept gap.
- **−** Accepting on someone's behalf, even tentatively, is mildly playing for them, and it clutters the Quest Log.
- **Edge cases:** a pencilled quest counts for nothing until kept; leave out solo quests; cap how many a player can hold.

**C. Auto turn-in as the party passes.** The quest is turned in for the member, online or not.
- **+** No detours and no stalls.
- **−** The player misses the completion text and the reward moment, and the story happens without them. Collect items are used up without asking, and item rewards are lost to full bags.

**D. Handed in, opened later.** Like C, but only the completion counts at once: gates open, the next step unlocks and the weekly clock starts. The XP, gold, items and the NPC's words wait in a "Waiting for you" section of the away recap until the player claims them with one tap.
- **+** Story doors never stall, and the player still gets the moment.
- **−** Completion becomes two-phase, with new saved state. Holding the XP keeps level gates shut; releasing it means levelling up while away. Either way the story moves on without them.

**E. Courier.** An online player sends a ready quest in from anywhere, after a delay or for a reduced reward.
- **+** The player can do it alone, and is present when they do.
- **−** NPC geography becomes optional for everyone. A reduced reward teaches that partying costs you. Does nothing for offline members.

**F. Nudges.** Fill the empty `quest` notification category: "Your party is at the Warden's. *Bridge Repairs* is ready to turn in." and "Your party is waiting for you at the North Gate." Online party mates get a party chat line.
- **+** Already built underneath. Gives the absent player a real reason to come back, which helps retention.
- **−** On Autorun the party is gone in a second, so a nudge needs H or G behind it. Risks notification fatigue.
- **Edge cases:** dedupe per quest; in-app by default, push opt-in.

**G. Party stops.** Any member can mark "I need to stop at {npc}", suggested from their ready quests and next story step. When the leader plans a route, the game asks "2 party stops on the way: add them?". The party pauses briefly at each stop while that member is online.
- **+** Gives plain members a voice while the leader keeps control. Social by design.
- **−** The route planner (`planRoute`) handles one destination, so stops are real work, and pausing conflicts with Autorun.

**H. "You've been there" turn-in.** The server marks a member's ready quest once the party has stood, with that member in it (online or offline), in a room whose NPC takes the quest. From then on the player can turn it in from anywhere, from the Quest Log, the recap or the battle tracker: "Turn in (you passed the Warden)". They still tap Turn In themselves, read the completion text and get the usual rewards.
- **+** No detours, and the Autorun window stops mattering. The player still gets the moment, and places still matter, because someone had to bring you there. Joining a party stops costing quest freedom. Easy to explain.
- **−** Doesn't open a story door while the member is offline; they have to log in, then one tap does it. NPCs feel slightly less present.
- **Edge cases:** passing before the quest is ready doesn't count; the mark survives leaving the party and is saved on the active entry.

**I. Carried through story doors.** Quest gates check only online or recently active members.
- **+** The party never stalls.
- **−** The absent player lands past their own story, may be stranded once they leave the party, and the every-member rule that fog now follows is reversed.

**Smaller levers.** A separate "takes turn-ins for" list on NPCs would let a town keep a quest board without that NPC also offering every quest; today the only way is listing the quest on more NPCs. And drops could favour a member whose quest collects that item.

### Comparison

| Option | Offline member | Party keeps moving | Player has the moment | Cost | Serves | Strains |
|---|---|---|---|---|---|---|
| A. Quest board | No | Leader can plan | Yes | S–M | Strong together, social | — |
| B. Offer to party | Accept gap only | Yes | Mostly | M | Strong together | One character (mildly) |
| C. Auto turn-in | Yes | Yes | **No** | S | Always running | One character, "make them play" |
| D. Escrow | Yes | Yes, doors too | Delayed | M | Always running, strong together | One character, on the story |
| E. Courier | No | Online only | Yes | S–M | — | Strong together (if penalised), places matter |
| F. Nudges | Brings them back | Somewhat | Yes | S | Social, retention | — |
| G. Party stops | Online only | Costs a little time | Yes | M–L | Strong together, social | — |
| H. Been there | One tap on return | Yes, except story doors | Yes | S–M | Always running, strong together, one character | Places matter (slightly) |
| I. Carried through | Yes | Yes | **No** | S | Always running | Every-member rule, the story |

---

## 4. Recommendation

Make other members' quests visible first. Then let the party bringing you there count, but never let the party do the quest for you.

**Phase 1: see it and hear it (S).** Build A and F together. Party mates' summaries go in the members list, as map pips and as a room panel line. Add two `quest` notifications: "your party is at your NPC" and "your party is waiting for you at {door}". In-app by default, push opt-in. Also fix the `QuestScope` comment. This alone turns most stalls into choices the leader can see.

**Phase 2: "You've been there" (S–M).** Build H, the best value for the work. Detours disappear, and a newcomer back from a night away turns in each ready quest from the recap with one tap, reading every line. With F, a story-door stall becomes a notification and one tap from the absent player.

**Phase 3, only if pain remains (M–L).** G gives members a say in the route, and B closes the accept gap if it shows up in practice. If story doors still stall for hours, consider D for main-story gate quests only.

**Not recommended:** C and I, because they play for the absent member. E isn't a party fix, and H already covers remote turn-in without a penalty.

**Trade-off to accept:** a story door still waits for the absent member to log in. The alternative is someone else playing their story.

**Measure:** how long quests sit at ready, stalls at quest doors where an offline member is the ✗, kicks soon after a lock card, and newcomer retention in parties against solo.

---

## 5. Open questions

1. Is "the owner taps Turn In" a hard line? The answer settles C and D.
2. For H, must the quest already be ready when the party passes? Should the mark expire?
3. Should "been there" also cover *accepting* story steps? That closes the accept gap without B.
4. Should main-story turn-ins still need the NPC's room, as a story beat?
5. What may party mates see: quest names, or only counts and NPC names? Should players be able to opt out?
6. A member absent for days at a story door: wait, remove (today), or carry them after N days?
7. Should "your party is waiting for you" go out by push by default, and how often?
8. Can any member add a party stop, or do leaders approve them?
9. Should a weekly quest's clock start when the quest became ready?
10. Should quest item drops favour the member who needs them?
