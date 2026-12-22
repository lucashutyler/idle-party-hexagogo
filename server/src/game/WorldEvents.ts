import { activeWorldEvents, fightConditions } from '@idle-party-rpg/shared';
import type { ActiveWorldEvent, FightConditions } from '@idle-party-rpg/shared';
import type { ContentStore } from './ContentStore.js';

type WorldEventContent = Pick<ContentStore, 'contentEpoch' | 'getAllWorldEvents' | 'hasTimedRoomEffects'>;

interface Moment {
  epoch: number;
  second: number;
  active: ActiveWorldEvent[];
  conditions: FightConditions;
}

/** Which world events run now and what they do to fights. See docs/architecture/content.md → World events. */
export class WorldEvents {
  /** Told every tick which running events want a notice; the listener keeps it to one per run. */
  onRunning?: (events: ActiveWorldEvent[]) => void;
  private moment: Moment | null = null;
  private seen = '';

  constructor(private readonly content: WorldEventContent, private readonly now: () => number = Date.now) {}

  active(): ActiveWorldEvent[] {
    return this.current().active;
  }

  conditions(): FightConditions {
    return this.current().conditions;
  }

  /** True when players should hear of a change: an event started, ended or was edited, or a room effect's hour turned. */
  tick(): boolean {
    const { active, conditions } = this.current();
    const definitions = this.content.getAllWorldEvents();
    const toAnnounce = active.filter(event => definitions[event.id]?.announce !== false);
    if (toAnnounce.length > 0) this.onRunning?.(toAnnounce);
    const seen = active.length > 0 || conditions.key ? JSON.stringify([active, conditions.key]) : '';
    if (seen === this.seen) return false;
    this.seen = seen;
    return true;
  }

  private current(): Moment {
    const now = this.now();
    const second = Math.floor(now / 1000);
    const epoch = this.content.contentEpoch;
    if (this.moment?.second !== second || this.moment.epoch !== epoch) {
      const active = activeWorldEvents(Object.values(this.content.getAllWorldEvents()), now);
      this.moment = { epoch, second, active, conditions: fightConditions(active, now, this.content.hasTimedRoomEffects()) };
    }
    return this.moment;
  }
}
