# Idle Party RPG

**An idle RPG you play with friends.** Your character joins a party, sets out across a hex map, and keeps fighting around the clock, whether you're watching or not.

**[Play now](https://play.idlepartyrpg.com)** in your browser, on phone or desktop.

## The game

- **Always running.** Your party fights, travels and levels up while you're away. Come back to see what happened.
- **Better together.** Up to five players share a party, and all five classes get stronger next to the others. No friends online? Hire some help.
- **Plan, then watch.** Choose your gear, skills and place on the grid. Fights play out in real time.
- **A world to uncover.** Explore room by room through the fog, with quests, dungeons, crafting, trading and guilds that fight over territory.

## The engine

This repo is the engine, not the world. Anyone can use it to build and run a world of their own.

- **Your content, no code.** Maps, monsters, items, skills, quests, dungeons, shops, cutscenes, lore, cosmetics, seasons, arenas, factions, homes, emotes and art are all data, edited in the built-in World Manager.
- **Safe changes.** Draft, check, publish, then deploy to a running game without a restart.
- **AI-friendly.** A built-in [MCP server](docs/architecture/mcp.md) lets AI assistants write content in a draft, then publish and deploy it. Artwork uploads go live at once.
- **Yours to host.** One Node.js server and a folder of JSON files. No database needed. Link a few servers, and players can [visit the other worlds](docs/hosting.md#link-worlds) with their own character.

A new server starts with a small sample world to play in and replace.

## Run it

You need Node.js 20 or newer (22 for a public server).

```bash
npm install
npm run build
npm run dev
```

Open http://localhost:3000 and sign in with any email address. No email is sent. Development mode adds a large test area and bot players to the sample world.

To open the World Manager, copy `.env.example` to `.env`, put your address in `ADMIN_EMAILS`, restart, sign in and go to `/admin`.

Ready for players? See [Hosting](docs/hosting.md).

## Contribute

Help is welcome, whatever you're good at:

- **Code:** pick an [open issue](https://github.com/lucashutyler/idle-party-hexagogo/issues) and read [AGENTS.md](AGENTS.md) first. It has the project rules, for people and AI tools alike. Changes go through pull requests.
- **Worlds:** build one on the engine and tell us what was missing.
- **Playing:** [report a bug or suggest an idea](https://github.com/lucashutyler/idle-party-hexagogo/issues/new).

It's TypeScript throughout: `shared/` holds the rules, `server/` runs the game and `client/` draws it. The details are in [docs/architecture](docs/architecture).

## License

[MIT](LICENSE). It covers what's in this repo, and contributions come under it too. The artwork and content of the world at play.idlepartyrpg.com are not included.
