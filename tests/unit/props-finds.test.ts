import { describe, expect, it } from 'vitest';
import { type Geo, bounds, triangleCount } from '../../src/core/geo';
import { FIND_ITEMS, PROPS } from '../../src/props/finds/index';
import { registerAllProps } from '../../src/props/index';
import { hasProp, propKeyCollisions } from '../../src/props/registry';
import { ITEM_ID_BASE, ITEM_SLOTS, closestUnfound, itemPickId, itemSlotOfId } from '../../src/world/findItems';

function finite(g: Geo): boolean {
  return [...g.pos, ...g.nor, ...g.col].every(Number.isFinite);
}

const built = PROPS.map((def) => ({ def, geo: def.build() }));

describe('things to find', () => {
  it('is a curated catalogue of 10 to 15 distinct, named small things', () => {
    expect(FIND_ITEMS.length).toBeGreaterThanOrEqual(10);
    expect(FIND_ITEMS.length).toBeLessThanOrEqual(15);
    expect(FIND_ITEMS.length).toBeGreaterThanOrEqual(ITEM_SLOTS);
    const keys = FIND_ITEMS.map((i) => i.key);
    const labels = FIND_ITEMS.map((i) => i.label);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(labels).size).toBe(labels.length);
    expect(keys.every((k) => k.startsWith('find.'))).toBe(true);
    expect(labels.every((l) => l.length > 0 && l.length <= 16 && l === l.toLowerCase())).toBe(true);
    expect(PROPS.map((p) => p.key)).toEqual(keys);
  });

  it('registers with the other prop libraries without key collisions', () => {
    registerAllProps();
    for (const { key } of FIND_ITEMS) expect(hasProp(key)).toBe(true);
    expect(propKeyCollisions().filter((k) => k.includes('find.'))).toEqual([]);
  });

  it.each(built.map((b) => [b.def.key, b] as const))('%s is small, rests on the ground and is centred', (_key, { geo }) => {
    expect(finite(geo)).toBe(true);
    expect(triangleCount(geo)).toBeGreaterThan(0);
    expect(triangleCount(geo)).toBeLessThanOrEqual(1500);
    const b = bounds(geo);
    expect(Math.abs(b.min[1])).toBeLessThan(0.03);
    const height = b.max[1] - b.min[1];
    expect(height).toBeGreaterThan(0.25);
    expect(height).toBeLessThan(1.4);
    expect(Math.abs((b.min[0] + b.max[0]) / 2)).toBeLessThan(0.25);
    expect(Math.abs((b.min[2] + b.max[2]) / 2)).toBeLessThan(0.3);
    expect(Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2])).toBeLessThan(1.2);
  });
});

describe('item pick ids', () => {
  it('round-trip, fit the 24-bit id buffer and stay clear of person ids', () => {
    for (let slot = 0; slot < ITEM_SLOTS; slot++) {
      expect(itemSlotOfId(itemPickId(slot))).toBe(slot);
      expect(itemPickId(slot)).toBeLessThan(2 ** 24);
    }
    /* people are person index + 1 (at most 16384 of them) */
    expect(ITEM_ID_BASE).toBeGreaterThan(16385);
    expect(itemSlotOfId(0)).toBe(-1);
    expect(itemSlotOfId(1)).toBe(-1);
    expect(itemSlotOfId(16384)).toBe(-1);
    expect(itemSlotOfId(ITEM_ID_BASE + ITEM_SLOTS)).toBe(-1);
  });
});

describe('hint target', () => {
  const pts = [
    { x: 10, z: 0, found: false },
    { x: -3, z: 4, found: false },
    { x: 0, z: -2, found: true },
    { x: 30, z: 30, found: false },
  ];
  it('is the closest thing not found yet, measured on the ground', () => {
    expect(closestUnfound(pts, 0, 0)).toBe(1);
    expect(closestUnfound(pts, 9, 1)).toBe(0);
    expect(closestUnfound(pts, 100, 100)).toBe(3);
  });
  it('skips found things even when they are closer', () => {
    expect(closestUnfound(pts, 0, -2)).toBe(1);
  });
  it('keeps the earlier one on a tie and is -1 when everything is found', () => {
    expect(closestUnfound([{ x: 1, z: 0, found: false }, { x: -1, z: 0, found: false }], 0, 0)).toBe(0);
    expect(closestUnfound(pts.map((q) => ({ ...q, found: true })), 0, 0)).toBe(-1);
    expect(closestUnfound([], 0, 0)).toBe(-1);
  });
});
