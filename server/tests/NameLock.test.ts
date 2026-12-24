import { describe, expect, it } from 'vitest';
import { NameLock } from '../src/worlds/NameLock.js';

function gate() {
  let open = () => {};
  const passed = new Promise<void>(resolve => { open = resolve; });
  return { passed, open };
}

describe('NameLock', () => {
  it('runs the steps of one name in order, one at a time', async () => {
    const lock = new NameLock();
    const seen: string[] = [];
    const first = gate();
    const steps = [
      lock.run('ann', async () => { seen.push('first starts'); await first.passed; seen.push('first ends'); }),
      lock.run('ann', async () => { seen.push('second'); }),
      lock.run('ann', async () => { seen.push('third'); }),
    ];
    await Promise.resolve();
    expect(seen).toEqual(['first starts']);
    first.open();
    await Promise.all(steps);
    expect(seen).toEqual(['first starts', 'first ends', 'second', 'third']);
  });

  it('does not make other names wait', async () => {
    const lock = new NameLock();
    const held = gate();
    const ann = lock.run('ann', () => held.passed);
    expect(await lock.run('bob', async () => 'done')).toBe('done');
    held.open();
    await ann;
  });

  it('goes on after a step that failed, and tells only its caller', async () => {
    const lock = new NameLock();
    const failed = lock.run('ann', async () => { throw new Error('disk full'); });
    const next = lock.run('ann', async () => 'ran');
    await expect(failed).rejects.toThrow('disk full');
    expect(await next).toBe('ran');
  });

  it('knows who is held and when nobody is', async () => {
    const lock = new NameLock();
    const [first, second] = [gate(), gate()];
    void lock.run('ann', () => first.passed);
    void lock.run('ann', () => second.passed);
    expect([lock.isHeld('ann'), lock.isHeld('bob')]).toEqual([true, false]);
    let idle = false;
    const waiting = lock.idle().then(() => { idle = true; });
    first.open();
    await new Promise(resolve => setImmediate(resolve));
    expect([idle, lock.isHeld('ann')]).toEqual([false, true]);
    second.open();
    await waiting;
    expect(lock.isHeld('ann')).toBe(false);
  });
});
