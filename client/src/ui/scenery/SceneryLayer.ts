import { placesNear, riverReach, spriteReach } from '@idle-party-rpg/shared';
import type { MapPoint, MapSceneryView, PlacedView, SceneryGround, SceneryMark, SceneryRiver } from '@idle-party-rpg/shared';
import type { BakeRoom } from '../MapBaker';
import type { LookBook } from '../tileLooks';
import { markReach, paintMark, paintRiver, spotOf } from './placedPainters';
import type { RiverRun, Spot } from './placedPainters';
import { paintInRoom } from './roomPainters';
import type { Ctx } from './roomPainters';

type Style = MapSceneryView['styles'][number];
type Sheet = NonNullable<MapSceneryView['sheet']>;
type Sprite = Sheet['sprites'][number];
interface FeatureSpot extends Spot { sprite: Sprite; size: number; height?: number }
type PlacedPart = { mark: SceneryMark; points: MapPoint[] } | { river: SceneryRiver; runs: RiverRun[] };

/** Everything drawn in one room. */
interface RoomPlan {
  style?: Style;
  under: PlacedPart[];
  over: PlacedPart[];
  features: FeatureSpot[];
  /** Tile types whose picture it needs. */
  art: Set<string>;
  /** Equal for two plans that draw the same. */
  look: string[];
}

export interface SceneryBrush {
  rand: () => number;
  /** A tile type's picture, or null until it has loaded. */
  picture: (type: string) => HTMLImageElement | null;
  /** Draws the room's own picture, for the types that keep it. */
  ownPicture: () => void;
}

/** With a tint or crop of its own, the picture is used as it is and not by the rules for its type. */
export function isPlainGround({ wash, crop }: SceneryGround): boolean {
  return wash === undefined && crop === undefined;
}

export function groundPicture(ground: SceneryGround, looks: LookBook): string {
  return isPlainGround(ground) ? looks.pictureOf(ground.type) : ground.type;
}

const cellKey = (col: number, row: number) => col * 65536 + row;

/** One map's scenery sorted by room. See docs/architecture/client.md → Map scenery. */
export class SceneryLayer {
  readonly sheetUrl: string | undefined;
  private readonly plans = new Map<BakeRoom, RoomPlan>();
  private readonly byCell: Map<number, BakeRoom>;
  private readonly sprites: Map<string, Sprite>;

  constructor(
    private readonly view: MapSceneryView, rooms: readonly BakeRoom[], private readonly sheet: HTMLImageElement | null, private readonly looks: LookBook,
  ) {
    this.sheetUrl = view.sheet?.url;
    this.sprites = new Map(view.sheet?.sprites.map(sprite => [sprite.name, sprite]));
    this.byCell = new Map(rooms.map(room => [cellKey(room.col, room.row), room]));
    this.planRooms();
    for (const painter of view.placed) this.planPlaced(painter);
    this.planFeatures();
  }

  get usualGround(): string | undefined {
    return this.view.usualGround;
  }

  /** Undefined when the content has no tints at all, null when none fits this type. */
  tintOf(type: string): string | null | undefined {
    const { tints } = this.view;
    return tints && (tints.find(tint => tint.types.includes(type))?.color ?? null);
  }

  get hidesShores(): boolean {
    return this.view.shores === false;
  }

  get changesBanks(): boolean {
    return this.hidesShores || !!this.view.softWaterEdges;
  }

  /** Tile types whose picture some room needs. */
  get art(): Set<string> {
    const types = new Set<string>(this.usualGround === undefined ? [] : [this.looks.pictureOf(this.usualGround)]);
    for (const plan of this.plans.values()) plan.art.forEach(type => types.add(type));
    return types;
  }

  /** Undefined for a room the player can't see, which gets no scenery. */
  planOf(room: BakeRoom): RoomPlan | undefined {
    return this.plans.get(room);
  }

  /** Whether the bank and foam between these two rooms are left out. */
  softens(a: BakeRoom, b: BakeRoom): boolean {
    return !!this.view.softWaterEdges && this.plans.has(a) && this.plans.has(b);
  }

  /** Draws all of a room but its ground, around the room's middle. */
  paint(ctx: Ctx, room: BakeRoom, { rand, picture, ownPicture }: SceneryBrush): void {
    const plan = this.plans.get(room);
    if (!plan) return;
    const { style, features } = plan;
    const keeps = style && this.view.keepArt?.types.includes(room.type) ? this.view.keepArt.layer : null;
    const inRoom = (painters: Style['paint'] = []) => {
      for (const painter of painters) {
        ctx.save();
        paintInRoom(ctx, painter, room, rand, this.drawSprite);
        ctx.restore();
      }
    };
    const drawOwn = () => {
      ctx.save();
      ownPicture();
      ctx.restore();
    };
    inRoom(style?.paint);
    if (keeps === 'under') drawOwn();
    this.paintPlaced(ctx, room, plan.under, picture);
    for (const { sprite, x, y, size, height } of features) this.stamp(ctx, sprite, x - room.x, y - room.y, size, height);
    inRoom(style?.over);
    this.paintPlaced(ctx, room, plan.over, picture);
    if (keeps === 'over') drawOwn();
  }

  private paintPlaced(ctx: Ctx, room: BakeRoom, parts: readonly PlacedPart[], picture: SceneryBrush['picture']): void {
    for (const part of parts) {
      ctx.save();
      ctx.translate(-room.x, -room.y);
      if ('mark' in part) paintMark(ctx, part.mark, part.points);
      else paintRiver(ctx, part.river, part.runs, part.river.texture ? picture(this.looks.pictureOf(part.river.texture.type)) : null);
      ctx.restore();
    }
  }

  private planRooms(): void {
    const { rooms, styles, keepArt } = this.view;
    const looks = styles.map(style => this.styleLook(style));
    for (const [col, row, index] of rooms) {
      const room = this.byCell.get(cellKey(col, row));
      if (!room) continue;
      const style = styles[index] as Style | undefined;
      const art = new Set<string>();
      if (style?.ground) art.add(groundPicture(style.ground, this.looks));
      const kept = style && keepArt?.types.includes(room.type) ? keepArt.layer : '';
      if (kept) art.add(room.type);
      this.plans.set(room, { style, under: [], over: [], features: [], art, look: [style ? looks[index] : '', kept] });
    }
  }

  private styleLook(style: Style): string {
    const names = [...style.paint ?? [], ...style.over ?? []].flatMap(painter => (painter.kind === 'sprite' ? painter.names : []));
    return JSON.stringify([style, names.map(name => this.spriteLook(name))]);
  }

  private spriteLook(name: string): string {
    const { sheet, shadow } = this.view;
    return JSON.stringify([sheet?.url, sheet?.columns, sheet?.rows, shadow, this.sprites.get(name)]);
  }

  private planFeatures(): void {
    const looks = new Map([...this.sprites.keys()].map(name => [name, this.spriteLook(name)]));
    for (const { sprite: name, at, size, height } of this.view.features) {
      const sprite = this.sprites.get(name);
      if (!sprite) continue;
      const spot = spotOf(at);
      const reach = spriteReach(sprite, this.view.shadow, size, height);
      const look = `${looks.get(name)}@${at}x${size}x${height ?? size}`;
      for (const plan of this.plansNear(spot, spot, { x: reach, y: reach })) {
        plan.features.push({ ...spot, sprite, size, height });
        plan.look.push(look);
      }
    }
  }

  private planPlaced(painter: PlacedView): void {
    const { rooms } = this.view;
    const allowed = painter.on && new Set(painter.on.flatMap(index => {
      const [col, row] = rooms[index] ?? [];
      return this.plans.get(this.byCell.get(cellKey(col, row))!) ?? [];
    }));
    const add = (plan: RoomPlan, part: PlacedPart, look: string) => {
      plan[painter.over ? 'over' : 'under'].push(part);
      plan.look.push(look);
    };
    if (painter.kind === 'river') {
      const { lines, on: _on, ...river } = painter;
      const base = JSON.stringify(river);
      const texture = river.texture && this.looks.pictureOf(river.texture.type);
      for (const [plan, runs] of this.riverRuns(lines, riverReach(river))) {
        if (allowed && !allowed.has(plan)) continue;
        if (texture) plan.art.add(texture);
        add(plan, { river, runs }, `${base}@${JSON.stringify(runs.map(({ from, points }) => [Math.round(from / 4), points]))}`);
      }
      return;
    }
    const { at, on: _on, ...rest } = painter;
    const reach = markReach(painter);
    if (!reach) return;
    const base = JSON.stringify(rest);
    const near = new Map<RoomPlan, MapPoint[]>();
    for (const point of at) {
      const spot = spotOf(point);
      for (const plan of this.plansNear(spot, spot, reach)) {
        if (allowed && !allowed.has(plan)) continue;
        const points = near.get(plan);
        if (points) points.push(point);
        else near.set(plan, [point]);
      }
    }
    for (const [plan, points] of near) add(plan, { mark: painter, points }, `${base}@${JSON.stringify(points)}`);
  }

  /** The stretches of a river that touch each room. */
  private riverRuns(lines: readonly { from: number; points: MapPoint[] }[], reach: number): Map<RoomPlan, RiverRun[]> {
    const runs = new Map<RoomPlan, RiverRun[]>();
    for (const { from, points } of lines) {
      const spots = points.map(spotOf);
      const last = new Map<RoomPlan, number>();
      let passed = from;
      for (let i = 1; i < spots.length; i++) {
        const [a, b] = [spots[i - 1], spots[i]];
        for (const plan of this.plansNear(a, b, { x: reach, y: reach })) {
          const list = runs.get(plan) ?? [];
          if (list.length === 0) runs.set(plan, list);
          if (last.get(plan) === i - 1) list[list.length - 1].points.push(b);
          else list.push({ from: passed, points: [a, b] });
          last.set(plan, i);
        }
        passed += Math.hypot(b.x - a.x, b.y - a.y);
      }
    }
    return runs;
  }

  /** Plans of the rooms that touch the box around two spots, grown by `reach`. */
  private plansNear(a: Spot, b: Spot, reach: Spot): RoomPlan[] {
    return placesNear(a, b, reach).flatMap(({ col, row }) => {
      const room = this.byCell.get(cellKey(col, row));
      return (room && this.plans.get(room)) ?? [];
    });
  }

  private readonly drawSprite = (ctx: Ctx, name: string, x: number, y: number, size: number): void => {
    const sprite = this.sprites.get(name);
    if (sprite) this.stamp(ctx, sprite, x, y, size);
  };

  private stamp(ctx: Ctx, { glow, ripples, pad, shadowDy, cell }: Sprite, x: number, y: number, width: number, height = width): void {
    const { sheet, shadow } = this.view;
    if (!sheet || !this.sheet) return;
    const oval = (color: string, dx: number, dy: number, rx: number, ry: number, tilt: number) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x + dx, y + height * dy, width * rx, height * ry, tilt, 0, Math.PI * 2);
      ctx.fill();
    };
    if (glow) {
      const radius = width * glow.radius;
      const middle = y + height * (glow.dy ?? 0);
      const halo = ctx.createRadialGradient(x, middle, 0, x, middle, radius);
      halo.addColorStop(0, glow.color);
      halo.addColorStop(1, glow.fadeTo ?? 'transparent');
      ctx.fillStyle = halo;
      ctx.fillRect(x - radius, middle - radius, radius * 2, radius * 2);
    }
    if (ripples) {
      ctx.strokeStyle = ripples.color;
      ctx.lineWidth = ripples.width;
      for (const radius of ripples.radii) {
        ctx.beginPath();
        ctx.ellipse(x, y + height * ripples.dy, width * radius, height * radius * ripples.squash, ripples.tilt, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (pad) oval(pad.color, 0, pad.dy, pad.rx, pad.ry, pad.tilt);
    if (shadow) oval(shadow.color, shadow.dx, shadowDy ?? shadow.dy, shadow.rx, shadow.ry, shadow.tilt);
    const w = this.sheet.naturalWidth / sheet.columns;
    const h = this.sheet.naturalHeight / sheet.rows;
    ctx.drawImage(this.sheet, (cell % sheet.columns) * w, Math.floor(cell / sheet.columns) * h, w, h, x - width / 2, y - height / 2, width, height);
  }
}

/** Whether a room is drawn differently, apart from its shores and edges. */
export function planChanged(before: SceneryLayer | null, after: SceneryLayer | null, room: BakeRoom): boolean {
  const a = before?.planOf(room)?.look;
  const b = after?.planOf(room)?.look;
  if (!a || !b) return a !== b;
  return a.length !== b.length || a.some((part, i) => part !== b[i]);
}
