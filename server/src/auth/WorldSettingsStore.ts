import path from 'path';
import { DEFAULT_WORLD_SETTINGS, worldSettingsProblem } from '@idle-party-rpg/shared';
import type { WorldSettings } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';

export interface WorldSettingsStore {
  load(): Promise<WorldSettings>;
  save(settings: WorldSettings): Promise<void>;
}

const SETTINGS_FILE = path.resolve('data', 'world-settings', 'settings.json');

export class JsonWorldSettingsStore implements WorldSettingsStore {
  constructor(private readonly file: string = SETTINGS_FILE) {}

  /** A missing file or field is the default. A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<WorldSettings> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return { ...DEFAULT_WORLD_SETTINGS };
      if (!isJsonObject(value)) throw new UnreadableDataFileError(this.file, new Error('it holds something other than settings'));
      const { playerCap = DEFAULT_WORLD_SETTINGS.playerCap, activeDays = DEFAULT_WORLD_SETTINGS.activeDays } = value as Partial<WorldSettings>;
      const problem = worldSettingsProblem({ playerCap, activeDays });
      if (problem) throw new UnreadableDataFileError(this.file, new Error(problem));
      return { playerCap, activeDays };
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[WorldSettingsStore] Moved an unreadable file to ${aside}; the usual limit of ${DEFAULT_WORLD_SETTINGS.playerCap} players applies until it is set again:`, err.cause);
      return { ...DEFAULT_WORLD_SETTINGS };
    }
  }

  async save(settings: WorldSettings): Promise<void> {
    await writeJsonFileAtomic(this.file, settings, { space: 2, fsync: true });
  }
}
