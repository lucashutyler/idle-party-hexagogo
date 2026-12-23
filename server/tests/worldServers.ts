import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import type { ServerMessage } from '@idle-party-rpg/shared';

const ENTRY = path.resolve(import.meta.dirname, '../src/index.ts');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const SECRET = 'only-for-this-test-'.repeat(3);

/** Set, even if empty, so a developer's own .env never reaches a test server. */
const NOTHING_ELSE = Object.fromEntries([
  'SESSION_SECRET_PREVIOUS', 'ADMIN_EMAILS', 'INVITE_ONLY', 'MCP_PUBLIC_URL', 'AWS_REGION', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'SES_FROM_EMAIL', 'SES_SNS_TOPIC_ARN',
  'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN', 'SERVER_ROLE', 'CONTENT_LINK_NAME', 'CONTENT_LINK_URL', 'CONTENT_LINK_TOKEN',
].map(name => [name, '']));

export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => { probe.listen(0, resolve); });
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => { probe.close(resolve); });
  return port;
}

/** The game server as it runs for players, in a process and folder of its own. */
export class WorldServer {
  log = '';
  private process?: ChildProcess;

  /** Two worlds need two host names: a browser keeps one sign-in for each. */
  constructor(readonly id: string, readonly name: string, readonly host: 'localhost' | '127.0.0.1', readonly port: number, readonly dir: string) {}

  get url(): string { return `http://${this.host}:${this.port}`; }
  get data(): string { return path.join(this.dir, 'data'); }

  async start(other?: WorldServer): Promise<void> {
    await fs.mkdir(this.data, { recursive: true });
    const links = other ? JSON.stringify([{ id: other.id, name: other.name, url: other.url, secret: SECRET }]) : '';
    const child = spawn(process.execPath, ['--import', TSX, ENTRY], {
      cwd: this.dir,
      env: { ...process.env, ...NOTHING_ELSE, NODE_ENV: 'test', PORT: String(this.port), APP_URL: this.url, SESSION_SECRET: 'test', WORLD_ID: this.id, SERVER_NAME: this.name, WORLD_LINKS: links, WORLD_GUEST_LIMIT: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.process = child;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text: Buffer) => { this.log += text.toString(); });
    await until(`${this.name} to start`, async () => {
      if (child.exitCode !== null) throw new Error(`${this.name} ended:\n${this.log.slice(-3000)}`);
      return fetch(`${this.url}/auth/session`).then(res => res.ok, () => false);
    });
  }

  /** Without a moment to save anything. */
  async kill(): Promise<void> {
    const child = this.process;
    this.process = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((resolve) => { child.once('exit', resolve); });
    child.kill('SIGKILL');
    await gone;
  }

  async read<T>(file: string): Promise<T> {
    return JSON.parse(await fs.readFile(path.join(this.data, file), 'utf-8')) as T;
  }

  async write(file: string, value: unknown): Promise<void> {
    await fs.writeFile(path.join(this.data, file), JSON.stringify(value));
  }
}

export async function until(what: string, check: () => Promise<unknown> | unknown, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!await check()) {
    if (Date.now() > deadline) throw new Error(`Waited too long for ${what}`);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

/** A browser as far as the servers can tell: cookies by host, and one socket. */
export class Browser {
  readonly messages: ServerMessage[] = [];
  closedWith?: number;
  private readonly cookies = new Map<string, Map<string, string>>();
  private socket?: WebSocket;

  async fetch(server: WorldServer, route: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await fetch(server.url + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: this.cookieFor(server), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const jar = this.cookies.get(server.id) ?? new Map<string, string>();
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    }
    this.cookies.set(server.id, jar);
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) as Record<string, unknown> : {} };
  }

  async signIn(server: WorldServer, email: string): Promise<void> {
    const { token } = (await this.fetch(server, '/auth/login', { email })).body;
    await this.fetch(server, `/auth/verify?token=${String(token)}`);
  }

  /** Resolves once the socket is open, or refused. */
  async open(server: WorldServer): Promise<void> {
    this.messages.length = 0;
    this.closedWith = undefined;
    const socket = new WebSocket(server.url.replace('http', 'ws'), { headers: { cookie: this.cookieFor(server) } });
    this.socket = socket;
    socket.on('message', (data) => { this.messages.push(JSON.parse((data as Buffer).toString()) as ServerMessage); });
    socket.on('close', (code) => { this.closedWith ??= code; });
    socket.on('error', () => { this.closedWith ??= 0; });
    await until('the socket', () => socket.readyState === WebSocket.OPEN || this.closedWith !== undefined);
  }

  send(message: object): void {
    this.socket?.send(JSON.stringify(message));
  }

  async next<T extends ServerMessage['type']>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
    const find = () => this.messages.find(message => message.type === type);
    await until(`"${type}"; got ${[...new Set(this.messages.map(message => message.type))].join(', ')}`, find, 20_000);
    return find() as Extract<ServerMessage, { type: T }>;
  }

  close(): void {
    this.socket?.close();
  }

  private cookieFor(server: WorldServer): string {
    return [...this.cookies.get(server.id) ?? []].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}
