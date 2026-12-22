import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { mountClient, withPreviewAddress } from '../src/clientPages.js';

const GAME_PAGE = path.resolve(import.meta.dirname, '../../client/index.html');
const imageOf = (html: string) => /<meta property="og:image" content="([^"]*)"/.exec(html)?.[1];

let dist: string;
let server: Server;
let base: string;

beforeAll(async () => {
  dist = await fs.mkdtemp(path.join(os.tmpdir(), 'client-pages-'));
  await fs.copyFile(GAME_PAGE, path.join(dist, 'index.html'));
  await fs.writeFile(path.join(dist, 'admin.html'), '<!doctype html>admin');
  await fs.writeFile(path.join(dist, 'app.js'), '1;');
  const app = express();
  mountClient(app, dist, 'https://game.example.test/');
  server = await new Promise<Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => { server.close(() => resolve()); });
  await fs.rm(dist, { recursive: true, force: true });
});

describe('the built client', () => {
  it.each(['/', '/index.html', '/?invite=abc', '/approve?token=x'])('gives %s a preview picture with a full address', async (url) => {
    const res = await fetch(base + url);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe('public, max-age=0');
    expect(imageOf(await res.text())).toBe('https://game.example.test/icon-512.png');
  });

  it('still serves files and the admin page', async () => {
    expect(await (await fetch(`${base}/app.js`)).text()).toBe('1;');
    expect(await (await fetch(`${base}/admin/items`)).text()).toContain('admin');
  });

  it.each([undefined, ' ', 'not an address'])('leaves the page alone when the server has no usable address: %s', async (appUrl) => {
    const html = await fs.readFile(GAME_PAGE, 'utf8');
    expect(withPreviewAddress(html, appUrl)).toBe(html);
  });
});
