import type { PrivacySettings } from '@idle-party-rpg/shared';
import { sanitizePrivacy } from '@idle-party-rpg/shared';

export type PrivacyRowKey = keyof PrivacySettings;

export interface PrivacyRow {
  key: PrivacyRowKey;
  label: string;
  options: readonly { id: string; label: string }[];
  desc: string;
}

export const PRIVACY_ROWS: readonly PrivacyRow[] = [
  {
    key: 'directMessages',
    label: 'Who can message you',
    options: [
      { id: 'everyone', label: 'Everyone' },
      { id: 'requests', label: 'Ask first if I don\'t know them' },
      { id: 'known', label: 'Friends, guild and party only' },
      { id: 'nobody', label: 'Nobody' },
    ],
    desc: 'With Ask first, a message from a player you don\'t know waits under Message requests in your DMs, without a notification. Players you have messaged before still get through. '
      + 'With the last two, replies from anyone left out don\'t arrive either, even if you wrote first. Senders aren\'t told. The game staff can always reach you, and blocks always apply.',
  },
  {
    key: 'friendRequests',
    label: 'Who can send you friend requests',
    options: [{ id: 'everyone', label: 'Everyone' }, { id: 'nobody', label: 'Nobody' }],
    desc: 'You can still send friend requests yourself.',
  },
  {
    key: 'shareLocation',
    label: 'Show where I am',
    options: [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }],
    desc: 'Friends and guildmates see your zone and room, and players can send their party to you with Go to. Off stops both. '
      + 'Players in your zone still see you on the map, and players you invite or ask to join still see where you are.',
  },
];

export function privacyChoice(privacy: PrivacySettings, key: PrivacyRowKey): string {
  const value = privacy[key];
  return typeof value === 'boolean' ? (value ? 'on' : 'off') : value;
}

export function changedPrivacy(privacy: PrivacySettings, key: PrivacyRowKey, choice: string): PrivacySettings {
  return sanitizePrivacy({ ...privacy, [key]: key === 'shareLocation' ? choice === 'on' : choice });
}
