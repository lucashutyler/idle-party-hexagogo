export const INN_AIMS = ['level', 'quests', 'dungeons', 'crafting', 'regular', 'newcomers'] as const;
export type InnAim = typeof INN_AIMS[number];

export const INN_AIM_LABELS: Readonly<Record<InnAim, string>> = {
  level: 'Levelling',
  quests: 'Quests',
  dungeons: 'Dungeons',
  crafting: 'Crafting',
  regular: 'A regular party',
  newcomers: 'New players welcome',
};

export const INN_NOTICE_MS = 3 * 24 * 60 * 60_000;
export const MAX_INN_AIMS = 3;
export const MAX_INN_BOARD_ROWS = 50;

/** What a player put up on the notice board every inn shares. */
export interface InnNotice {
  aims: InnAim[];
  /** Epoch ms. */
  postedAt: number;
  expiresAt: number;
}

export interface InnBoardRow {
  /** Who put it up. */
  username: string;
  className?: string;
  level: number;
  guildTag?: string;
  aims: InnAim[];
  expiresAt: number;
  /** Set when a party of two or more is looking, rather than one player. */
  party?: {
    /** Players in it, without hired fighters. */
    size: number;
    /** Free places; hired fighters take one each. */
    seats: number;
    members: { className?: string; level: number }[];
  };
  /** A player who would take any invite now, or a party that says yes to anyone who asks. */
  atOnce?: true;
}

export function isInnAim(value: unknown): value is InnAim {
  return (INN_AIMS as readonly unknown[]).includes(value);
}

/** The aims without repeats, or null when there are none, too many or one is unknown. */
export function readInnAims(raw: unknown): InnAim[] | null {
  if (!Array.isArray(raw) || !raw.every(isInnAim)) return null;
  const aims = [...new Set(raw)];
  return aims.length > 0 && aims.length <= MAX_INN_AIMS && aims.length === raw.length ? aims : null;
}

/** A saved notice, or undefined when it is unreadable, over, or would last longer than one put up now. */
export function sanitizeInnNotice(raw: unknown, now: number): InnNotice | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { aims: rawAims, postedAt, expiresAt } = raw as Record<string, unknown>;
  const aims = readInnAims(rawAims);
  if (!aims || !Number.isFinite(postedAt) || !Number.isFinite(expiresAt)) return undefined;
  const ends = expiresAt as number;
  if (ends <= now || ends > now + INN_NOTICE_MS) return undefined;
  return { aims, postedAt: postedAt as number, expiresAt: ends };
}

export interface ClientRequestInnBoardMessage {
  type: 'request_inn_board';
}

/** Replaces the notice the player has up. */
export interface ClientPostInnNoticeMessage {
  type: 'post_inn_notice';
  aims: InnAim[];
}

export interface ClientRemoveInnNoticeMessage {
  type: 'remove_inn_notice';
}

export type ClientInnMessage = ClientRequestInnBoardMessage | ClientPostInnNoticeMessage | ClientRemoveInnNoticeMessage;

export interface ServerInnBoardMessage {
  type: 'inn_board';
  notices: InnBoardRow[];
  /** Notices left out because the board was full. */
  more: number;
}
