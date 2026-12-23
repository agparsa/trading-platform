/**
 * Where a curve's points fall inside its box: along the width by their order,
 * and up the height between the lowest and the highest, with nothing always in
 * view. For drawing only; the figures themselves are written from the server's
 * strings.
 */
export interface CurveShape {
  x(index: number): number;
  y(value: number): number;
}

/** Room for the line's own thickness at the top and the foot. */
const INSET = 3;

export function curveShape(points: readonly number[], width: number, height: number): CurveShape {
  const top = Math.max(...points, 0);
  const foot = Math.min(...points, 0);
  const span = top - foot || 1;
  return {
    x: (index) => (points.length < 2 ? 0 : (index / (points.length - 1)) * width),
    y: (value) => INSET + (height - INSET * 2) * (1 - (value - foot) / span),
  };
}

/** The point nearest to a thumb at `x`, off either end included. */
export function pointNear(x: number, width: number, count: number): number {
  if (count < 2 || width <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.round((x / width) * (count - 1))));
}
