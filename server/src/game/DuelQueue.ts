/** How long one turn of the event loop may go to fights that nobody watches. */
const SLICE_MS = 8;
const STEPS_PER_CHECK = 20;

export interface SteppedFight {
  readonly done: boolean;
  advance(maxSteps: number): void;
}

/** Fights that run in the background, one at a time and a slice at a time, so no player's own fight waits for them. */
export class DuelQueue {
  private last: Promise<unknown> = Promise.resolve();

  /** False when `isStopped` came true first. Rejects when the fight breaks off. */
  run(fight: SteppedFight, isStopped: () => boolean): Promise<boolean> {
    const turn = this.last.then(() => this.fightOut(fight, isStopped));
    this.last = turn.catch(() => {});
    return turn;
  }

  private async fightOut(fight: SteppedFight, isStopped: () => boolean): Promise<boolean> {
    while (!fight.done) {
      const until = performance.now() + SLICE_MS;
      do fight.advance(STEPS_PER_CHECK); while (!fight.done && performance.now() < until);
      await new Promise(resolve => setImmediate(resolve));
      if (isStopped()) return false;
    }
    return true;
  }
}
