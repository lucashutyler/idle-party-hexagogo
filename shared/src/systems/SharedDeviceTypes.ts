/** Accounts that signed in from the same browser, for staff to look at. Nothing acts on them. See docs/architecture/auth.md → Shared devices. */

export type DeviceReviewStatus = 'watching' | 'allowed';

export const MAX_DEVICE_NOTE = 500;

export interface DeviceReview {
  /** The accounts that shared a device when it was decided. */
  emails: string[];
  status: DeviceReviewStatus;
  note: string;
  by: string;
  at: number;
}

export interface SharedDeviceGroup {
  emails: string[];
  /** Null when nobody has looked, or an account joined since. */
  review: DeviceReview | null;
  /** What was decided before another account joined. */
  outdated?: DeviceReview;
}
