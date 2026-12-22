import path from 'path';
import type { DeviceReview } from '@idle-party-rpg/shared';
import { UnreadableDataFileError, isDamagedDataFileError, isJsonObject, moveAside, readJsonFile, writeJsonFileAtomic } from '../game/JsonFiles.js';

export interface DeviceReviewStore {
  load(): Promise<DeviceReview[]>;
  save(reviews: readonly DeviceReview[]): Promise<void>;
}

const REVIEW_FILE = path.resolve('data', 'moderation', 'device-reviews.json');

export class JsonDeviceReviewStore implements DeviceReviewStore {
  constructor(private readonly file: string = REVIEW_FILE) {}

  /** A damaged file is moved aside, so the next save can't write over it. */
  async load(): Promise<DeviceReview[]> {
    try {
      const value = await readJsonFile<unknown>(this.file);
      if (value === undefined) return [];
      if (!Array.isArray(value) || !value.every(isReview)) {
        throw new UnreadableDataFileError(this.file, new Error('it holds something other than a list of reviews'));
      }
      return value;
    } catch (err) {
      if (!isDamagedDataFileError(err)) throw err;
      const aside = await moveAside(this.file);
      console.error(`[DeviceReviewStore] Moved an unreadable file to ${aside}; starting with no reviews:`, err.cause);
      return [];
    }
  }

  async save(reviews: readonly DeviceReview[]): Promise<void> {
    await writeJsonFileAtomic(this.file, reviews, { space: 2 });
  }
}

function isReview(value: unknown): value is DeviceReview {
  return isJsonObject(value) && Array.isArray(value.emails) && value.emails.every(email => typeof email === 'string')
    && (value.status === 'watching' || value.status === 'allowed') && typeof value.note === 'string'
    && typeof value.by === 'string' && typeof value.at === 'number';
}
