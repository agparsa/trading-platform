import { describe, expect, it } from 'vitest';
import { RING_SWEEP, ringArc, ringPoint, roundedPolygon, sidePaths } from './shapes';

const numbers = (path: string) => (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

describe('a rounded polygon', () => {
  it('closes, and stays inside its corners', () => {
    const path = roundedPolygon([
      { x: 0, y: 0, r: 8 },
      { x: 40, y: 0, r: 8 },
      { x: 40, y: 20, r: 8 },
      { x: 0, y: 20, r: 8 },
    ]);
    expect(path).toMatch(/^M.*Z$/);
    expect(Math.max(...numbers(path))).toBeLessThanOrEqual(40);
    expect(Math.min(...numbers(path))).toBeGreaterThanOrEqual(0);
  });

  it('never rounds past the middle of a side', () => {
    // A 20-high side with 30-point corners: both stop at 10.
    const path = roundedPolygon([
      { x: 0, y: 0, r: 30 },
      { x: 100, y: 0, r: 30 },
      { x: 100, y: 20, r: 30 },
      { x: 0, y: 20, r: 30 },
    ]);
    expect(path).toContain('100 10');
  });

  it('is nothing with fewer than three corners', () => {
    expect(roundedPolygon([{ x: 0, y: 0, r: 0 }])).toBe('');
  });
});

describe('the two sides of a trade', () => {
  const shape = { width: 300, height: 64, lean: 20, gap: 4, radius: 14, seamRadius: 6 };

  it('are the same shape turned about the middle, so neither side is the bigger target', () => {
    const { sell, buy } = sidePaths(shape);
    const xs = (path: string) => numbers(path).filter((_, index) => index % 2 === 0);
    const reach = (values: number[]) => Math.max(...values) - Math.min(...values);
    expect(reach(xs(sell))).toBeCloseTo(reach(xs(buy)), 5);
    expect(Math.min(...xs(sell))).toBe(0);
    expect(Math.max(...xs(buy))).toBe(300);
  });
});

describe('the ring', () => {
  it('starts at three o’clock and stops where the arrow leaves', () => {
    expect(ringPoint(100, 10, 0)).toEqual({ x: 95, y: 50, degrees: 0 });
    expect(ringPoint(100, 10, 1).degrees).toBe(RING_SWEEP);
    // Upper right: the way out of the G.
    expect(ringPoint(100, 10, 1).x).toBeGreaterThan(50);
    expect(ringPoint(100, 10, 1).y).toBeLessThan(50);
  });

  it('keeps a share inside the arc', () => {
    expect(ringPoint(100, 10, -1)).toEqual(ringPoint(100, 10, 0));
    expect(ringPoint(100, 10, 7)).toEqual(ringPoint(100, 10, 1));
  });

  it('knows its own length', () => {
    const { length } = ringArc(100, 10);
    expect(length).toBeCloseTo(2 * Math.PI * 45 * (RING_SWEEP / 360), 5);
  });
});
