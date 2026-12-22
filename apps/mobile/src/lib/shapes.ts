/**
 * The app's two drawn shapes, as SVG paths: the mark's ring, and the Sell and
 * Buy halves that meet on a slant. Geometry only — pixels, never prices.
 */

export interface Corner {
  readonly x: number;
  readonly y: number;
  /** How far the corner is rounded off. */
  readonly r: number;
}

const n = (value: number) => Number(value.toFixed(2));

/** A closed polygon with each corner rounded by its own radius. */
export function roundedPolygon(corners: readonly Corner[]): string {
  const count = corners.length;
  if (count < 3) return '';
  const at = (index: number) => corners[(index + count) % count] as Corner;
  /** The point `r` along the way from a corner towards its neighbour. */
  const towards = (from: Corner, to: Corner) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    // Never past the middle: two roundings on a short side must not cross.
    const step = Math.min(from.r, length / 2) / length;
    return { x: from.x + (to.x - from.x) * step, y: from.y + (to.y - from.y) * step };
  };
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const corner = at(i);
    const enter = towards(corner, at(i - 1));
    const leave = towards(corner, at(i + 1));
    parts.push(
      `${i === 0 ? 'M' : 'L'}${n(enter.x)} ${n(enter.y)}`,
      `Q${n(corner.x)} ${n(corner.y)} ${n(leave.x)} ${n(leave.y)}`,
    );
  }
  return `${parts.join(' ')} Z`;
}

export interface SideShape {
  readonly width: number;
  readonly height: number;
  /** How far the seam leans, top to bottom. */
  readonly lean: number;
  /** The space between the halves. */
  readonly gap: number;
  readonly radius: number;
  readonly seamRadius: number;
}

/**
 * Sell on the left and Buy on the right, parted by a seam that leans the way
 * the mark's arrow rises. Both halves are the same size.
 */
export function sidePaths(shape: SideShape): { sell: string; buy: string } {
  const { width, height, lean, gap, radius, seamRadius } = shape;
  const middle = width / 2;
  const top = middle + lean / 2;
  const foot = middle - lean / 2;
  return {
    sell: roundedPolygon([
      { x: 0, y: 0, r: radius },
      { x: top - gap / 2, y: 0, r: seamRadius },
      { x: foot - gap / 2, y: height, r: seamRadius },
      { x: 0, y: height, r: radius },
    ]),
    buy: roundedPolygon([
      { x: top + gap / 2, y: 0, r: seamRadius },
      { x: width, y: 0, r: radius },
      { x: width, y: height, r: radius },
      { x: foot + gap / 2, y: height, r: seamRadius },
    ]),
  };
}

/** The mark's G is an arc of this many degrees; the arrow leaves by the gap. */
export const RING_SWEEP = 318;

/**
 * The mark's arc, from the G's bar at three o'clock round clockwise to where
 * its arrow leaves, and how long it is — what a gauge fills.
 */
export function ringArc(size: number, stroke: number): { path: string; length: number } {
  const c = size / 2;
  const r = Math.max(0, c - stroke / 2);
  const end = (RING_SWEEP * Math.PI) / 180;
  return {
    path: `M${n(c + r)} ${n(c)} A${n(r)} ${n(r)} 0 1 1 ${n(c + r * Math.cos(end))} ${n(c + r * Math.sin(end))}`,
    length: r * end,
  };
}

/** Where a share of the ring (0–1) falls, for a mark across its track. */
export function ringPoint(
  size: number,
  stroke: number,
  share: number,
): { x: number; y: number; degrees: number } {
  const c = size / 2;
  const r = Math.max(0, c - stroke / 2);
  const degrees = Math.min(Math.max(share, 0), 1) * RING_SWEEP;
  const a = (degrees * Math.PI) / 180;
  return { x: n(c + r * Math.cos(a)), y: n(c + r * Math.sin(a)), degrees: n(degrees) };
}
