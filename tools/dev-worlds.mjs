// Two linked worlds with the same content, for trying out travel between worlds: node tools/dev-worlds.mjs
// Build shared and client first. The worlds' files are in .dev-worlds, or in the folder named by the first argument, and stay between runs.
// Set ADMIN_EMAILS to look at the World Manager.
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ASSET_KINDS, ASSET_KIND_INFO } from '@idle-party-rpg/shared';
import { preview } from 'vite';

const REPO = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(REPO, 'server/src/index.ts');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const SITE = path.resolve(process.env.SITE_DIR ?? path.join(REPO, 'client/dist'));
const ROOT = path.resolve(process.argv[2] ?? path.join(REPO, '.dev-worlds'));
const PORT = Number(process.env.PORT ?? 3101);
const SECRET = 'only-for-worlds-on-this-computer'.repeat(2);
/** Two host names, because a browser keeps one sign-in for each. */
const WORLDS = [
  { id: 'east', name: 'Eastmarch', host: 'localhost', port: PORT },
  { id: 'west', name: 'Westmarch', host: '127.0.0.1', port: PORT + 1 },
].map(world => ({ ...world, url: `http://${world.host}:${world.port}`, gamePort: world.port + 10, dir: path.join(ROOT, world.id) }));
const [east, west] = WORLDS;

/** Set, even if empty, so a developer's own .env never reaches these servers. */
const NOTHING_ELSE = Object.fromEntries([
  'SESSION_SECRET_PREVIOUS', 'INVITE_ONLY', 'MCP_PUBLIC_URL', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'SES_FROM_EMAIL', 'SES_SNS_TOPIC_ARN',
  'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN', 'SERVER_ROLE',
  'CONTENT_LINK_NAME', 'CONTENT_LINK_URL', 'CONTENT_LINK_TOKEN', 'WORLD_GUEST_LIMIT',
].map(name => [name, '']));

/** @type {Set<import('node:child_process').ChildProcess>} */
const running = new Set();

function start(world, linkedTo) {
  const links = linkedTo ? JSON.stringify([{ id: linkedTo.id, name: linkedTo.name, url: linkedTo.url, secret: SECRET }]) : '';
  const child = spawn(process.execPath, ['--import', TSX, ENTRY], {
    cwd: world.dir,
    env: { ...process.env, ADMIN_EMAILS: process.env.ADMIN_EMAILS ?? '', ...NOTHING_ELSE, NODE_ENV: process.env.NODE_ENV ?? 'development', PORT: String(world.gamePort), APP_URL: world.url, SESSION_SECRET: 'dev-worlds', WORLD_ID: world.id, SERVER_NAME: world.name, WORLD_LINKS: links },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  child.stdout.on('data', text => process.stdout.write(String(text).replace(/^(?=.)/gm, `[${world.id}] `)));
  running.add(child);
  child.once('exit', () => running.delete(child));
  return child;
}

function stop(child) {
  return new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill();
  });
}

async function answers(world, child) {
  while (!await fetch(`http://localhost:${world.gamePort}/auth/session`).then(res => res.ok, () => false)) {
    if (child.exitCode !== null) throw new Error(`${world.name} did not start.`);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}

function serve(world) {
  const target = `http://localhost:${world.gamePort}`;
  return preview({
    root: path.join(REPO, 'client'),
    configFile: false,
    logLevel: 'error',
    build: { outDir: SITE },
    preview: {
      host: world.host,
      port: world.port,
      strictPort: true,
      open: false,
      proxy: {
        ...Object.fromEntries(['/auth', '/api', ...ASSET_KINDS.map(kind => ASSET_KIND_INFO[kind].mount)].map(mount => [mount, { target }])),
        '^/\\?': { target, ws: true },
      },
    },
  });
}

const exists = file => stat(file).then(() => true, () => false);

async function firstStart() {
  await rm(west.dir, { recursive: true, force: true });
  await mkdir(east.dir, { recursive: true });
  const child = start(east);
  await answers(east, child);
  await stop(child);

  const data = path.join(east.dir, 'data');
  const file = path.join(data, 'world.json');
  const world = JSON.parse(await readFile(file, 'utf8'));
  const { col, row } = world.startTile;
  for (const tile of world.tiles) if (tile.mapId === world.defaultMapId && tile.col === col && tile.row === row) tile.worldGate = true;
  await writeFile(file, JSON.stringify(world));

  await mkdir(path.join(west.dir, 'data'), { recursive: true });
  const isContent = name => name.endsWith('.json') && !/^(bot_|accounts|guilds)/.test(name);
  for (const name of (await readdir(data)).filter(isContent)) await copyFile(path.join(data, name), path.join(west.dir, 'data', name));
}

async function end() {
  await Promise.all([...running].map(stop));
  process.exit(0);
}
process.on('SIGINT', end);
// A test that started this has ended.
process.on('disconnect', end);

if (!await exists(path.join(SITE, 'index.html'))) throw new Error('Build shared and client first.');
if (!await exists(path.join(west.dir, 'data/world.json'))) await firstStart();
await Promise.all([answers(east, start(east, west)), answers(west, start(west, east))]);
await Promise.all(WORLDS.map(serve));
console.log(`${east.name}: ${east.url}\n${west.name}: ${west.url}\nThe start room is a world gate. Ctrl+C stops both.`);
process.send?.('ready');
