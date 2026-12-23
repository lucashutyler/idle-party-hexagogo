import { MapBaker } from '../../ui/MapBaker';

const SLICE_MS = 8;
const MAX_TEXTURE = 8192;

/** The game's map painter, run a slice per frame outside the map screen. */
export class BakeLoop {
  readonly baker = new MapBaker(() => this.schedule());
  private frame = 0;

  /** `requestArt` asks the painter for the pictures of what is in view. */
  constructor(private readonly requestArt: () => void, private readonly pixelRatio?: number) {}

  bake(): void {
    if (this.baker.beginTerrain(MAX_TEXTURE, this.pixelRatio ?? (window.devicePixelRatio || 1))) this.schedule();
    this.requestArt();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
    this.baker.stop();
  }

  private schedule(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(() => this.step());
  }

  private step(): void {
    this.frame = 0;
    const { baker } = this;
    if (baker.isBaking) baker.stepTerrain(SLICE_MS);
    else if (baker.shouldRebakeForArt()) this.bake();
    else baker.stepArt(SLICE_MS);
    if (baker.isBaking || baker.hasPendingArt) this.schedule();
  }
}
