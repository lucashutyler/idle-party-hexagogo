import type { DeviceReview, DeviceReviewStatus, SharedDeviceGroup } from '@idle-party-rpg/shared';
import { MAX_DEVICE_NOTE, stripTextDirectionControls } from '@idle-party-rpg/shared';
import type { AccountStore } from '../auth/AccountStore.js';
import { sharedDeviceGroups } from '../auth/sharedDevices.js';
import type { DeviceReviewStore } from './DeviceReviewStore.js';

/** What staff decided about accounts that share a device. Only a label: nothing here touches an account. See docs/architecture/auth.md → Shared devices. */
export class DeviceReviewService {
  private reviews: DeviceReview[] = [];
  private changing: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: DeviceReviewStore,
    private readonly accounts: Pick<AccountStore, 'getAllAccounts' | 'findByEmail'>,
    private readonly now: () => number = Date.now,
  ) {}

  /** Reviews of accounts that are gone are dropped. */
  async load(): Promise<void> {
    const saved = await this.store.load();
    this.reviews = withoutEmails(saved, email => !this.accounts.findByEmail(email));
    if (this.reviews.length !== saved.length || this.reviews.some((review, i) => review !== saved[i])) await this.store.save(this.reviews);
  }

  /** A reviewed group stays after its shared sign-ins drop out of the short session history, so staff can still see and clear the note. */
  groups(): SharedDeviceGroup[] {
    const accounts = this.accounts.getAllAccounts();
    const existing = new Set(accounts.map(account => account.email));
    const reviewed = withoutEmails(this.reviews, email => !existing.has(email)).map(review => review.emails);
    return sharedDeviceGroups(accounts, reviewed).map(emails => {
      const review = this.reviews.find(r => emails.every(email => r.emails.includes(email))) ?? null;
      const outdated = review ? undefined : [...this.reviews].reverse().find(r => r.emails.some(email => emails.includes(email)));
      return { emails, review, ...(outdated ? { outdated } : {}) };
    });
  }

  get unreviewedCount(): number {
    return this.groups().filter(group => !group.review).length;
  }

  /** Files one group exactly as the staff member saw it; a null `status` forgets it. False when the group has changed since. */
  review(emails: readonly string[], status: DeviceReviewStatus | null, note: string, by: string): Promise<boolean> {
    const change = async (): Promise<boolean> => {
      const wanted = new Set(emails);
      const group = this.groups().find(g => g.emails.length === wanted.size && g.emails.every(email => wanted.has(email)));
      if (!group) return false;
      const others = withoutEmails(this.reviews, email => wanted.has(email));
      const next = status === null ? others : [...others, {
        emails: group.emails, status, note: stripTextDirectionControls(note).trim().slice(0, MAX_DEVICE_NOTE), by, at: this.now(),
      }];
      await this.store.save(next);
      this.reviews = next;
      return true;
    };
    const result = this.changing.then(change, change);
    this.changing = result.catch(() => {});
    return result;
  }
}

/** One account alone shares nothing, so a review left with one goes too. */
function withoutEmails(reviews: readonly DeviceReview[], isGone: (email: string) => boolean): DeviceReview[] {
  return reviews.flatMap(review => {
    const emails = review.emails.filter(email => !isGone(email));
    if (emails.length === review.emails.length) return [review];
    return emails.length > 1 ? [{ ...review, emails }] : [];
  });
}
