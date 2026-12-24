/** Runs the steps that change one player's visit one after another. Not re-entrant: a step that waits for its own name never ends. */
export class NameLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  /** Runs `task` once every earlier one for `name` is over, however those ended. */
  run<T>(name: string, task: () => Promise<T>): Promise<T> {
    const done = (this.tails.get(name) ?? Promise.resolve()).then(task);
    const tail: Promise<void> = done.then(() => {}, () => {}).then(() => {
      if (this.tails.get(name) === tail) this.tails.delete(name);
    });
    this.tails.set(name, tail);
    return done;
  }

  /** Whether a step for `name` is under way or waiting. */
  isHeld(name: string): boolean {
    return this.tails.has(name);
  }

  /** Resolves once nobody holds or waits for a lock. */
  async idle(): Promise<void> {
    while (this.tails.size > 0) await Promise.all(this.tails.values());
  }
}
