import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, openSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, preview, type ProxyOptions } from 'vite';
import { BASE_URL, GAME_PORT, WEB_PORT } from './ports';
import { writeContent, writePlayers } from './world';

const E2E_DIR = import.meta.dirname;
const REPO = path.resolve(E2E_DIR, '..');
const RUN_DIR = path.join(E2E_DIR, '.run', String(WEB_PORT));
const SITE_DIR = path.join(RUN_DIR, 'site');
const GAME_CWD = path.join(RUN_DIR, 'game');
const CLIENT_CONFIG = path.join(REPO, 'client/vite.config.ts');
const GAME_URL = `http://localhost:${GAME_PORT}`;

/** Set, even if empty, so a developer's own .env never reaches the test server. */
const GAME_ENV = {
  NODE_ENV: 'test',
  PORT: String(GAME_PORT),
  APP_URL: BASE_URL,
  SESSION_SECRET: 'e2e',
  SESSION_SECRET_PREVIOUS: '',
  ADMIN_EMAILS: '',
  INVITE_ONLY: '',
  MCP_PUBLIC_URL: '',
  AWS_REGION: '',
  AWS_ACCESS_KEY_ID: '',
  AWS_SECRET_ACCESS_KEY: '',
  SES_FROM_EMAIL: '',
  SES_SNS_TOPIC_ARN: '',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
  VAPID_SUBJECT: '',
  // Made up: discordStandIn.ts answers in Discord's place.
  DISCORD_CLIENT_ID: 'e2e-app',
  DISCORD_CLIENT_SECRET: 'e2e-secret',
  DISCORD_BOT_TOKEN: 'e2e-bot',
  DISCORD_INVITE_URL: 'https://discord.gg/e2e-game',
  DISCORD_MESSAGES_PER_DAY: '',
};

function toGame(context: string): [string, ProxyOptions] {
  return [context, { target: GAME_URL }];
}

async function start(): Promise<void> {
  rmSync(RUN_DIR, { recursive: true, force: true });
  // The server reads and writes ./data, so its own working directory keeps it off the real one.
  mkdirSync(GAME_CWD, { recursive: true });
  writePlayers(path.join(GAME_CWD, 'data'));

  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  execFileSync(process.execPath, [tsc, '-p', path.join(REPO, 'shared')], { stdio: 'inherit' });

  const log = openSync(path.join(RUN_DIR, 'game.log'), 'a');
  const game = spawn(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(path.join(E2E_DIR, 'discordStandIn.ts')).href, path.join(REPO, 'server/src/index.ts')], {
    cwd: GAME_CWD,
    env: { ...process.env, ...GAME_ENV },
    stdio: ['ignore', log, log],
  });
  game.on('exit', code => process.exit(code ?? 1));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => game.kill(signal));

  await build({ root: path.join(REPO, 'client'), configFile: CLIENT_CONFIG, logLevel: 'error', build: { outDir: SITE_DIR, emptyOutDir: true } });
  while (!await fetch(`${GAME_URL}/auth/session`).then(res => res.ok, () => false)) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }

  await writeContent();

  const { ASSET_KINDS, ASSET_KIND_INFO } = await import('../shared/src/assets/AssetKinds');
  await preview({
    root: path.join(REPO, 'client'),
    configFile: false,
    build: { outDir: SITE_DIR },
    preview: {
      port: WEB_PORT,
      strictPort: true,
      open: false,
      proxy: {
        ...Object.fromEntries(['/auth', '/api', ...ASSET_KINDS.map(kind => ASSET_KIND_INFO[kind].mount)].map(toGame)),
        '^/\\?': { target: GAME_URL, ws: true },
      },
    },
  });
}

void start();
