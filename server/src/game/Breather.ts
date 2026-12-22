/** Fights and sockets share the thread, so long work on content hands it back this often. */
const SLICE_MS = 15;

/** Lets other work run once a slice of time is used up. Call `breathe` between steps. */
export class Breather {
  private sliceStart = performance.now();

  async breathe(): Promise<void> {
    if (performance.now() - this.sliceStart < SLICE_MS) return;
    await new Promise(resolve => setImmediate(resolve));
    this.sliceStart = performance.now();
  }
}
