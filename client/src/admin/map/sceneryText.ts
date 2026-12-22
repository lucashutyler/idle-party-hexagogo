import type { MapSceneryDefinition, RoomPainter } from '@idle-party-rpg/shared';

/** What the text box holds: everything but the parts with their own form. */
export type SceneryRules = Omit<MapSceneryDefinition, 'id' | 'sheet' | 'features'>;

const LINE_WIDTH = 110;

function onOneLine(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(onOneLine).join(', ')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const fields = Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => `${JSON.stringify(key)}: ${onOneLine(v)}`);
  return fields.length > 0 ? `{ ${fields.join(', ')} }` : '{}';
}

/** JSON with every list and object that fits on one line kept there. */
export function tidyJson(value: unknown, indent = ''): string {
  const short = onOneLine(value);
  if (typeof value !== 'object' || value === null || indent.length + short.length <= LINE_WIDTH) return short;
  const inner = `${indent}  `;
  const isList = Array.isArray(value);
  const lines = isList
    ? value.map(item => inner + tidyJson(item, inner))
    : Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => `${inner}${JSON.stringify(key)}: ${tidyJson(v, inner)}`);
  return `${isList ? '[' : '{'}\n${lines.join(',\n')}\n${indent}${isList ? ']' : '}'}`;
}

export function rulesOf({ id: _id, sheet: _sheet, features: _features, ...rules }: MapSceneryDefinition): SceneryRules {
  return rules;
}

/** The text as an object, or what is wrong with it. */
export function parseObject(text: string, what: string): { value: Record<string, unknown> } | { problem: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (err) {
    return { problem: `${what}: ${err instanceof Error ? err.message : 'not JSON'}` };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { problem: `${what} must be an object in braces.` };
  return { value: value as Record<string, unknown> };
}

export function parseRules(text: string): { value: SceneryRules } | { problem: string } {
  const parsed = parseObject(text, 'Styles and patterns');
  if ('problem' in parsed) return parsed;
  const misplaced = ['id', 'sheet', 'features'].find(key => key in parsed.value);
  if (misplaced) return { problem: `Styles and patterns can't hold "${misplaced}": it has its own place in this window.` };
  return { value: parsed.value as unknown as SceneryRules };
}

/** Takes text still being typed, so nothing about its shape is sure. */
export function styleLabel(style: unknown, index: number): string {
  const { where } = (style ?? {}) as { where?: unknown };
  if (where === undefined) return `${index + 1}: every other room`;
  const { types, walkable, area, rooms } = (where ?? {}) as Record<string, unknown>;
  const parts = [
    ...(Array.isArray(types) ? types.map(String) : []),
    ...(typeof walkable === 'boolean' ? [walkable ? 'walkable' : 'blocked'] : []),
    ...(area ? ['an area'] : []),
    ...(Array.isArray(rooms) ? [`${rooms.length} rooms`] : []),
  ];
  return `${index + 1}: ${parts.join(', ').slice(0, 60)}`;
}

/** Painters to start from, in greys. */
export const SCENERY_PRESETS: Record<string, RoomPainter[]> = {
  Stairs: [
    { kind: 'bars', count: 5, step: 6, length: 30, width: 6, colors: ['#404040'] },
    { kind: 'bars', count: 5, step: 6, offset: [0, -1.5], length: 30, width: 3, colors: ['#c0c0c0'] },
  ],
  Rails: [
    { kind: 'bars', count: 7, step: 10, length: 26, width: 4, colors: ['#404040'] },
    { kind: 'bars', angle: 1.5708, count: 2, step: 17, length: 70, width: 2, colors: ['#b0b0b0'] },
  ],
  Planks: [
    { kind: 'path', look: 'planks', bands: [[14, '#303030']], square: true, boards: { colors: ['#808080', '#909090', '#888888'], highlight: '#c0c0c0', nail: '#404040' } },
  ],
  Bricks: [
    { kind: 'masonry', brick: [18, 8], gap: 0.6, mortar: '#303030', colors: ['#707070', '#7c7c7c', '#686868'], light: '#ffffff30', shade: '#00000050' },
  ],
  Tape: [
    { kind: 'rope', from: [-23, -12], to: [23, -12], bend: [0, 8], strands: [[7, '#505050'], [4, '#a0a0a0']], posts: 'tall' },
  ],
};
