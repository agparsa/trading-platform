import { describe, expect, it } from 'vitest';
import { curveShape, pointNear } from './curve-shape';
import { equityView, inASquare } from './equity-view';

describe('an account’s worth over some days', () => {
  it('is what it did from the first day to the last, summed exactly', () => {
    const view = equityView([
      { day: '2026-12-01', equity: '100000.10' },
      { day: '2026-12-02', equity: '100250.35' },
      { day: '2026-12-04', equity: '99500.05' },
    ]);
    expect(view?.change).toBe('-500.05');
    expect(view?.percent).toBe('-0.50');
    expect(view?.line).toEqual([0, 250.25, -500.05]);
  });

  it('is nothing with no days, and has no percent of an account that began empty', () => {
    expect(equityView([])).toBeNull();
    const view = equityView([
      { day: '2026-12-01', equity: '0' },
      { day: '2026-12-02', equity: '500' },
    ]);
    expect(view).toMatchObject({ change: '500.00', percent: null });
  });

  it.each([
    ['57.62', '+58'],
    ['-0.40', '-<1'],
    ['0.00', '0'],
    ['-999.60', '-1.0k'],
    ['999.40', '+999'],
    ['1240.21', '+1.2k'],
    ['-12400', '-12k'],
    ['2500000', '+2.5m'],
  ])('writes %s as %s in a day’s square', (net, short) => {
    expect(inASquare(net)).toBe(short);
  });
});

describe('the shape of the line', () => {
  it('keeps every point in the box, and nothing in view', () => {
    const { x, y } = curveShape([0, 40, -20], 300, 100);
    expect([x(0), x(1), x(2)]).toEqual([0, 150, 300]);
    expect(y(40)).toBe(3);
    expect(y(-20)).toBe(97);
    expect(y(0)).toBeGreaterThan(y(40));
    expect(y(0)).toBeLessThan(y(-20));
  });

  it('finds the point under a thumb, off either end included', () => {
    expect(pointNear(0, 300, 31)).toBe(0);
    expect(pointNear(152, 300, 31)).toBe(15);
    expect(pointNear(-40, 300, 31)).toBe(0);
    expect(pointNear(900, 300, 31)).toBe(30);
    expect(pointNear(10, 0, 31)).toBe(0);
  });
});
