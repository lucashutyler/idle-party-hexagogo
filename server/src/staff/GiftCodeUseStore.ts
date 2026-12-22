import { constants } from 'fs';
import { copyFile, mkdir, open, readFile } from 'fs/promises';
import path from 'path';
import { isJsonObject, isMissingFileError, writeFileAtomic } from '../game/JsonFiles.js';

export interface GiftCodeUse {
  id: string;
  setId: string;
  email: string;
  username: string;
  code: string;
  at: number;
  /** Counted, but maybe not in the mailbox yet. */
  pending?: true;
}

/** Who used which gift code. A use written again, with the same id, takes the place of the earlier one. */
export interface GiftCodeUseStore {
  load(): Promise<GiftCodeUse[]>;
  /** On disk once this returns. A failed write may leave some of `uses` behind. */
  append(uses: readonly GiftCodeUse[]): Promise<void>;
  /** Replaces everything. */
  save(uses: readonly GiftCodeUse[]): Promise<void>;
}

export const GIFT_CODE_USES_FILE = path.resolve('data', 'staff', 'gift-code-uses.jsonl');

const NEW_LINE = 10;

/** One use a line, so a use costs the same however many came before. */
export class JsonlGiftCodeUseStore implements GiftCodeUseStore {
  /** Where the whole lines end. Anything after it is a write that failed. */
  private end = 0;

  constructor(private readonly file: string = GIFT_CODE_USES_FILE) {}

  /** Lines that can't be read are skipped, never the whole file: a lost use is a gift that can be taken twice. */
  async load(): Promise<GiftCodeUse[]> {
    const bytes = await readFile(this.file).catch(err => {
      if (isMissingFileError(err)) return Buffer.alloc(0);
      throw err;
    });
    this.end = bytes.lastIndexOf(NEW_LINE) + 1;
    const uses = new Map<string, GiftCodeUse>();
    let damaged = 0;
    for (const line of bytes.toString('utf-8', 0, this.end).split('\n')) {
      if (!line.trim()) continue;
      const use = parseUse(line);
      if (use) uses.set(use.id, use);
      else damaged++;
    }
    if (damaged > 0) {
      const aside = `${this.file}.unreadable-${Date.now()}`;
      await copyFile(this.file, aside);
      console.error(`[GiftCodeUseStore] Left out ${damaged} unreadable line(s); the file as it was is ${aside}`);
      await this.save([...uses.values()]);
    }
    return [...uses.values()];
  }

  async append(uses: readonly GiftCodeUse[]): Promise<void> {
    if (uses.length === 0) return;
    const bytes = Buffer.from(toLines(uses), 'utf-8');
    await mkdir(path.dirname(this.file), { recursive: true });
    const handle = await open(this.file, constants.O_RDWR | constants.O_CREAT);
    try {
      await handle.truncate(this.end);
      await handle.write(bytes, 0, bytes.length, this.end);
      await handle.sync();
    } finally {
      await handle.close();
    }
    this.end += bytes.length;
  }

  async save(uses: readonly GiftCodeUse[]): Promise<void> {
    const text = toLines(uses);
    await writeFileAtomic(this.file, text, { fsync: true });
    this.end = Buffer.byteLength(text, 'utf-8');
  }
}

function toLines(uses: readonly GiftCodeUse[]): string {
  return uses.map(use => `${JSON.stringify(use)}\n`).join('');
}

function parseUse(line: string): GiftCodeUse | null {
  try {
    const value: unknown = JSON.parse(line);
    return isJsonObject(value) && [value.id, value.setId, value.email, value.code].every(field => typeof field === 'string')
      ? value as unknown as GiftCodeUse : null;
  } catch {
    return null;
  }
}
