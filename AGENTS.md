# Idle Party RPG contributor rules

Keep all shared instructions in `AGENTS.md`. Update this file whenever the rules change. `CLAUDE.md` imports it directly. Before opening or updating a PR, check the patch notes and game version requirements below against the full diff.

## Project Overview

Idle Party RPG — a multiplayer idle RPG on a hexagonal world map. Characters fight, move, and progress 24/7 whether the player is connected or not. Built as an npm-workspaces monorepo: `shared/` (pure logic + types), `client/` (vanilla TS + three.js world map + DOM UI), `server/` (Node + WebSocket).

## Branch Policy

**`main` is a locked branch.** All changes go through pull requests — never commit directly to `main`.

## Game Design Philosophy

- **One character per player** — all mechanics incentivize this.
- **Weak solo, strong together** — every class benefits greatly from partying with any other class.
- **No item replaces a class** — No item may remove the need for another class: a little armor or damage on items is fine, but nothing that gives one class another class's role.
- **Henchmen** — hireable NPCs for players without friends online yet.
- **Always running** — game state persists and progresses whether connected or not.
- **Always in a party** — every player is always in a party, even if solo. A solo party is auto-created on login/restore. Leaving a multi-player party auto-creates a new solo party. Players can always position themselves on the 3x3 grid.
- **Always in combat** — the party is never truly idle; combat triggers continuously on every tile (towns, forests, etc.). Combat is shared per-party — all members fight the same monsters together. Combat is real-time and timer-based: every combatant acts on its own action timer (each class at its own speed, monsters per their `attackInterval`, all stretched by the `COMBAT_PACE` constant), skills are cards with charge, recovery and cast times in seconds (older content: cooldowns), a class's Attack among them, and the server streams events + snapshots to clients (see `docs/architecture/combat.md`). Targeting is grid-based (same row first, front-line preference, scan up before down). Battles end when all monsters are dead (victory), all players reach 0 HP or the fight stalls (defeat), or — overworld only — auto-retreat pulls the party out of a fight its win forecast says it will lose. A wipe in an overworld room, or a Run that stays in it, costs only the usual pause between fights; a wipe in a dungeon ends the run.
- **Server authoritative** — combat resolved server-side, updates pushed to clients.
- **Database-driven content** — tiles, monsters, quests stored in DB, managed via game manager.
- **Instanced worlds** — soft-capped at 1000 players (characters online or played in the last 30 days; both numbers are set in the World Manager). Once full, new players join only by invite; nobody who has a character is ever locked out. See `docs/architecture/auth.md` → When the world is full.
- **Web-first** — mobile-friendly is the primary use case, desktop fully supported.

## Commands

```bash
npm run dev          # Start server (:3001) + client (:3000) concurrently
npm run dev:client   # Client only
npm run dev:server   # Server only
npm run build        # Build shared → client → server
npm start            # Production: NODE_ENV=production, serves client + WS from one port
npm run test         # Run all tests (vitest)
npm run test:shared  # Shared package tests only
npm run test:e2e     # Browser and accessibility tests (Playwright; once first: npx playwright install chromium)
npm run typecheck    # tsc --build (all packages)
```

**Worktree build quirk**: The worktree has no `node_modules` — npm workspace symlinks resolve through the main repo's `node_modules`, which points to the main repo's `shared/dist/`. Two failure modes follow from this, both invisible to a local `npm run typecheck` but caught by CI's `npm ci`:

- **Stale `shared/dist`**: If the worktree's shared source has diverged from main, `tsc` sees stale types and reports false errors. The shared build script auto-detects worktrees and copies `dist/` back to the main repo after `tsc`, so `npm run build` handles this automatically.
- **Removed deps still resolve**: `npm uninstall <pkg> --workspace=...` updates the worktree's `package.json` but doesn't touch the main repo's `node_modules`, so any orphan `import` of `<pkg>` still type-checks locally even though the package is no longer declared. CI does a clean `npm ci` and explodes.

**Whenever you remove a dependency**, before pushing: `grep -rn "from ['\"]<pkg>['\"]\\|require(['\"]<pkg>['\"]" client/src server/src shared/src` to find orphan imports the local typecheck won't catch. Delete the orphan files (or restore the dep) before committing.

- **Missing deps in a fresh worktree**: if `npm run typecheck` reports `Cannot find module 'X'` (TS2307) for a real dependency (e.g. `three`, `happy-dom`), the worktree's `node_modules` is incomplete — run `npm install` in the worktree once to populate it, then re-run. Don't treat such an error as a code problem until you've confirmed the package actually resolves.

**Dev seed**: when `NODE_ENV !== 'production'`, `GameLoop.init` calls into `server/src/game/DevSeed.ts`, which procedurally injects 20 extra zones / ~1000 rooms with zone-scaled monsters and the dev raid "The Sunken Throne" and one test cutscene (`shared/src/seed/SeedDevWorld.ts`), plus 100 bot players grouped into ~30 parties. Both passes are idempotent — the content pass skips once the raid dungeon (`DEV_RAID_DUNGEON_ID`) exists; a world with the marker zone (`dev_sunscar_plains`) but no raid is an older dev world and is upgraded once without clobbering edits (see `docs/architecture/content.md` → Monster system). The player pass probes `bot_001`'s save file. To re-seed from scratch, delete all 28 content files (`rm data/{monsters,items,zones,world,encounters,sets,shops,henchmen,tile-types,recipes,npcs,quests,dungeons,skills,skill-slots,design-notes,world-events,map-scenery,cutscenes,themes,game-rules}.json data/lore/pages.json data/cosmetics/cosmetics.json data/emotes/emotes.json data/boss-schedules/schedules.json data/seasons/seasons.json data/arenas/arenas.json data/factions/factions.json data/home-plans/home-plans.json`; deleting only some of them stops the boot) or `data/bot_*.json` (for bots). Bots live in dev zones (col 30+, far from the production starting island) so they don't crowd the real player.

## Architecture

Use `Glob`/`Grep`/`ls` to navigate the source tree — no point duplicating it here. For deeper context on specific subsystems, read the topic docs on demand:

- [`docs/architecture/combat.md`](docs/architecture/combat.md) — real-time timeline engine, classes, skill cards (triggers, casts, interrupts, cooldowns), monsters, hit pipeline and invariants, duels between players and the rule that they never change fights against monsters, events/snapshots, server battle loop, combat message protocol, journal vs live log.
- [`docs/architecture/content.md`](docs/architecture/content.md) — `ContentStore`, parameterized shared functions, zones, monsters, walls, items, `InventoryView`, sets, dungeons, shops, seasons, factions, home plans and furniture, world map, fog of war, item-gated tiles, tile types, `WorldCache`, artwork & imagery (`ASSET_KIND_INFO`), content versioning.
- [`docs/architecture/arena.md`](docs/architecture/arena.md) — arenas: teams and sign-ups, rounds, pairing and ratings, tournaments and their prizes, season ladders, the queue shared with the guild war, messages.
- [`docs/architecture/codex.md`](docs/architecture/codex.md) — the Codex: what counts as discovered, saved knowledge, recording hooks, `request_codex` snapshot and `codexVersion` marker, content index, secrecy invariant, limits; the client window, `data-codex` links and travel from an entry.
- [`docs/architecture/social.md`](docs/architecture/social.md) — Social tab segments (Party/Guild/Friends/Ranks), chat protocol and blocking, user popup, View Player, async trades, gift mailbox, commissions, the player Market, player homes, social badges, `ClientSocialState`.
- [`docs/architecture/notifications.md`](docs/architecture/notifications.md) — pluggable notification framework: event registry, `NotificationService` dispatcher, channel drivers (in-app/browser push/email/Discord), preferences, inbox persistence, PWA/service worker/Web Push.
- [`docs/architecture/auth.md`](docs/architecture/auth.md) — email sign-in flow (code or same-browser link, sign-in limits), WS session-cookie auth, `_dt` device fingerprinting, account deactivation/appeals.
- [`docs/architecture/input-limits.md`](docs/architecture/input-limits.md) — checks and limits on what clients send: WebSocket message schemas and rate limits, REST body checks, what a new message type or admin route has to add.
- [`docs/architecture/client.md`](docs/architecture/client.md) — multi-screen DOM shell (phone column, desktop grid and rail, top HUD, utility strip), navigation (`navigate`, Back, Escape), `GameClient` subscriber pattern (state replay), combat screen (playback, log buffer, layouts, status chip, FX, skill bar, reduced motion), three.js world map (baked layers, fog, DOM overlay), room sheet, RoomView, docked chat, Hero and Craft screens, cutscenes (player, when they start, screen readers), ModalStack, performance budgets, image-everywhere convention, browser tab resume, hex coordinates, A* pathfinding, visual style (fonts, tokens, stylesheet cascade), UI state persistence.
- [`docs/architecture/admin-dashboard.md`](docs/architecture/admin-dashboard.md) — World Manager layout, density tokens, modal forms, per-tab notes.
- [`docs/architecture/analytics.md`](docs/architecture/analytics.md) — player analytics: what is recorded and what is not, the client tracker, naming a new screen or window, storage and retention, how each number in the report is counted.
- [`docs/architecture/mcp.md`](docs/architecture/mcp.md) — MCP content-authoring server: transport, bearer-token auth, `DraftEditor`, tool catalog (read/notes/write/assets/validate), design notes, guardrails.
- [`docs/architecture/worlds.md`](docs/architecture/worlds.md) — travel between linked servers: settings, signed calls, records and states of a visit, what is guaranteed after a crash, who is let in, guest rules, home while a player is away, world gates and the screens.
- [`docs/architecture/persistence.md`](docs/architecture/persistence.md) — `PlayerSaveData` schema, `GameStateStore`/`JsonFileStore`, swappable-store data folder convention.

For game design background see `ideas/skill-trees.md`, `ideas/encounters.md`, `ideas/equipment_update_v1.md`, `ideas/backlog-2026-april.md`, `ideas/ui-overhaul-may-2026.md`, `ideas/party-quests.md` (party members' quests while someone is away; undecided).

## Maintenance Rules

These rules are load-bearing — follow them every time, not just when convenient.

### Updating docs

When you change architecture, file structure, or game design, update the affected `docs/architecture/*.md` file and `README.md`. If a change makes a top-level rule in this file wrong (e.g. new persistence step), update this file too. Keep the README a short pitch for the game and the engine: setup for operators goes in `docs/hosting.md`, and open work goes in GitHub issues.

### State persistence

When adding or changing any per-player game state (new systems, new fields on `PlayerSession`, `ServerParty`, etc.), update the save/restore logic:
1. Update `PlayerSaveData` in `GameStateStore.ts` with the new field(s).
2. Update `PlayerSession.toSaveData()` to serialize the new state.
3. Update `PlayerSession.fromSaveData()` to restore the new state.
4. If the state lives in a sub-system (like `UnlockSystem`), ensure that system supports restoration from saved data.

### Usernames as keys

A new system that stores usernames implements `UsernameKeyed`, joins the list that `PlayerManager.renamePlayer` walks, and is filled in `server/tests/PlayerRenameLeaks.test.ts`. See `docs/architecture/social.md` → Renames.

### Patch notes

Every PR that ships a user-visible change adds (or appends to) **one entry** in the `PATCH_NOTES` array at the top of `client/src/screens/PatchNotes.ts` — don't fragment a single PR's bullets across multiple version entries. Version format: `YYYY.MM.DD.N` where `N` is the release number for that day (starting at 1); if today's `.N` already exists from an earlier PR, bump to `.N+1`. Each entry has a `version` string and a `notes: string[]`.

**Bullets must be player-facing and non-technical** — describe what changed from a player's perspective, not the implementation. Replace jargon like "static-layer bake", "world units", "self-substitution" with phrases like "map performance improvements", or omit entirely if there's nothing useful to say to a player. Technical detail belongs in the PR description and `docs/architecture/`, not in patch notes.

**Admin dashboard (World Manager) features are not player-visible** — admin-only changes get no patch notes entry and no `GAME_VERSION` bump. A PR that mixes admin tooling with player-facing changes only lists the player-facing parts.

Also bump `GAME_VERSION` in `shared/src/systems/BattleTypes.ts` to match. The server's version-change detector (`GameLoop.init`) then auto-broadcasts the update in server chat on next boot, so no manual broadcast wiring is needed.

### Data folder convention

Everything in `data/` must be persisted behind a swappable store interface — never read/write files directly from game logic. Add new persistent data by extending an existing store or defining a new interface. See `docs/architecture/persistence.md` for the full list of stores.

### Content versioning

When adding a new content type to the game, include it in `ContentSnapshot` (`server/src/game/VersionStore.ts`) and in `ContentStore.toSnapshot()` / `replaceAll()` so it ships in draft/publish/deploy snapshots. It must also be readable with an API token — in the REST export routes and, where MCP can write it, an MCP read tool. When a content interface changes, list the field in `server/src/game/BundleShapes.ts` (it won't compile otherwise), update the MCP `get_content_schema` cheat sheet and bump `MCP_SCHEMA_VERSION` too. See `docs/architecture/mcp.md` → Data coverage.

### Privacy Notice

When a change affects what is collected about players, who receives it or how long it is kept, update `client/public/privacy.html` and its date in the same PR.

### Seed data is not live content

The game is content-managed: `ContentStore.load()` seeds defaults **only** when no data files exist at all. After first boot, each server's content is whatever lives in its own `data/`, authored through the World Manager and MCP and shipped via draft → publish → deploy. Different live servers can hold entirely different content.

So never infer what the game contains from the source tree. Grepping the repo tells you what a *fresh* world starts with and what this checkout happens to hold — it does not tell you what any running server has. Claims like "nothing references X, so no live content is affected" are unsupportable; say "the seed defaults don't reference X" and treat the real blast radius as unknown. This matters most when writing issues, PR descriptions, or anything where a severity or priority depends on what operators actually authored.

### UI terminology

In all user-facing text (UI labels, error messages, combat log), refer to hex tiles as **"rooms"**. Code internals (variable names, class names, comments) may still use "tile" — the rename is UI-only.

## Code Conventions

- **Indentation**: 2 spaces.
- **Semicolons**: always.
- **Naming**: PascalCase classes, camelCase methods/properties, UPPER_SNAKE_CASE constants.
- **Strict TS**: no implicit any, no unused locals/parameters, no fallthrough in switch.
- **Imports**: client/server import shared via `@idle-party-rpg/shared`; within-package imports use relative paths.
- **Class layout**: properties → constructor → public methods → private methods.
- **Error handling**: defensive checks with early returns.
- **State-driven client renders**: any repaint driven by a state push, server message or timer goes through `deferWhilePressed` / `setHtml` (`client/src/ui/render.ts`) — a plain `innerHTML` rebuild on a push swallows clicks. See `docs/architecture/client.md` → State-driven re-rendering.
- **Tests**: aim for coverage on all non-rendering logic (systems, utils, pathfinding, server).
- **Comments**: the code is the explanation. Comment only what the code cannot say itself.

### Comments

Default to **no comment**. A comment is a failure to make the code self-descriptive — reach for a clearer name, a smaller function, or a named constant first. Design rationale, feature descriptions and "why we chose this" belong in `docs/architecture/*.md`, not in the source.

**Delete on sight:**
- Anything restating what the next line does (`// Add to new party's battle`).
- Design rationale, history, or the reasoning behind an approach.
- Narrative explanation of how a feature works — that is what the topic docs are for.
- Section banners and decorative dividers inside a function.
- Multi-sentence paragraphs. If it takes a paragraph, it belongs in a doc.

**Worth keeping**, and only as one terse line:
- A landmine, where the obvious edit is the wrong one (`// keep-when-absent: an absent key means keep, not clear`).
- A constraint imposed from outside the file that the reader cannot see (a protocol quirk, a browser bug, an ordering requirement).
- `TODO`/`FIXME` with enough context to act on.

JSDoc on an exported symbol is fine when it says something the signature does not — one or two lines, not an essay. If a reviewer needs the full story, link the doc: `See docs/architecture/social.md`.
