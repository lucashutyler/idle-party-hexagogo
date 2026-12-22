import { LIVE_ACTIVITIES } from '@idle-party-rpg/shared';
import type { LiveActivity, LiveCount, LiveOverview } from '@idle-party-rpg/shared';
import type { PartySnapshot } from '../game/PartyBattleManager.js';

const ROOMS_SHOWN = 15;
const CHECK_EVERY_MS = 1000;
const CHECKS_PER_MINUTE = 60;

interface LiveLabels {
  zone(id: string): string;
  room(id: string): string;
}

type PartyCounts = Omit<LiveOverview, 'memoryMb' | 'worstDelayMs'>;

export function summarizeParties(parties: readonly PartySnapshot[], online: ReadonlySet<string>, labels: LiveLabels): PartyCounts {
  const activities = new Map<LiveActivity, LiveCount>();
  const zones = new Map<string, LiveCount>();
  const rooms = new Map<string, LiveCount>();
  const add = <K extends string>(counts: Map<K, LiveCount>, id: K, isOnline: boolean): void => {
    let count = counts.get(id);
    if (!count) counts.set(id, count = { id, label: '', online: 0, offline: 0 });
    count[isOnline ? 'online' : 'offline']++;
  };
  for (const party of parties) {
    add(activities, activityOf(party), party.members.some(name => online.has(name)));
    for (const name of party.members) {
      add(zones, party.zoneId, online.has(name));
      add(rooms, party.roomId, online.has(name));
    }
  }
  const fullest = (counts: Map<string, LiveCount>, labelOf: (id: string) => string, limit = Infinity): LiveCount[] =>
    [...counts.values()]
      .sort((a, b) => b.online + b.offline - a.online - a.offline || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map(count => ({ ...count, label: labelOf(count.id) }));
  return {
    battles: parties.filter(party => party.fighting).length,
    parties: parties.length,
    activities: (Object.entries(LIVE_ACTIVITIES) as [LiveActivity, string][]).map(([id, label]) => {
      const { online: here = 0, offline = 0 } = activities.get(id) ?? {};
      return { id, label, online: here, offline };
    }),
    zones: fullest(zones, labels.zone),
    rooms: fullest(rooms, labels.room, ROOMS_SHOWN),
    occupiedRooms: rooms.size,
  };
}

function activityOf(party: PartySnapshot): LiveActivity {
  if (party.inDungeon) return 'dungeon';
  if (party.travelling) return 'travelling';
  return party.fighting ? 'fighting' : 'waiting';
}

/** How late a one-second timer runs: the longest wait anything else had, too. */
export class DelayMonitor {
  private timer?: ReturnType<typeof setInterval>;
  private lastAt = 0;
  private checks = 0;
  private worst = 0;
  private finished: number | null = null;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** The worst delay of the last full minute. The first call starts the measuring. */
  read(): number | null {
    if (!this.timer) {
      this.lastAt = this.now();
      this.timer = setInterval(() => this.check(), CHECK_EVERY_MS);
      this.timer.unref();
    }
    return this.finished;
  }

  private check(): void {
    const at = this.now();
    this.worst = Math.max(this.worst, at - this.lastAt - CHECK_EVERY_MS);
    this.lastAt = at;
    if (++this.checks < CHECKS_PER_MINUTE) return;
    this.finished = Math.round(this.worst);
    this.checks = 0;
    this.worst = 0;
  }
}
