import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFileAtomic } from '../src/game/JsonFiles.js';

describe('writeFileAtomic', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'json-files-')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('replaces a file that something else has open for a moment', async () => {
    const file = path.join(dir, 'state.json');
    await writeFile(file, 'old');
    const reader = await open(file, 'r');
    const closing = new Promise(resolve => setTimeout(resolve, 60)).then(() => reader.close());
    await writeFileAtomic(file, 'new');
    await closing;
    expect(await readFile(file, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['state.json']);
  });

  it('still fails, and leaves nothing behind, when the file can never be replaced', async () => {
    const file = path.join(dir, 'taken');
    await mkdir(path.join(file, 'full'), { recursive: true });
    await expect(writeFileAtomic(file, 'new')).rejects.toThrow();
    expect(await readdir(dir)).toEqual(['taken']);
  });
});
