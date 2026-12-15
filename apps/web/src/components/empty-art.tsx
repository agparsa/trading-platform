/**
 * Small line drawings for empty panels, one per kind of emptiness, so an empty
 * panel says what would be there rather than only that nothing is. Drawn on a
 * 64 by 48 grid in the muted ink, with one stroke in the signal colour — the
 * thing the trader's next action would put there. The lines draw themselves
 * in once when the panel appears (`.tp-draw`, off under reduced motion).
 * Decorative: the sentence beside it says the same thing in words.
 */
export type EmptyArt = 'positions' | 'orders' | 'history' | 'alerts' | 'search' | 'inbox';

const MUTED: Readonly<Record<EmptyArt, readonly string[]>> = {
  // Candles on a baseline: the book is empty, the market is not.
  positions: [
    'M6 42h52',
    'M14 14v24M11 20h6v12h-6z',
    'M30 8v24M27 12h6v14h-6z',
    'M46 18v20M43 22h6v10h-6z',
  ],
  // A price line and a level waiting above it.
  orders: ['M6 42h52', 'M6 34l10-6 8 4 10-10 8 5 10-7 8 3'],
  // A statement: lines of trades on a sheet with a folded corner.
  history: ['M16 6h24l10 10v28H16z', 'M40 6v10h10', 'M22 24h20M22 31h20M22 38h12'],
  // A bell.
  alerts: ['M20 32V22a12 12 0 0 1 24 0v10l4 5H16z', 'M28 41a4 4 0 0 0 8 0'],
  // A list behind a lens.
  search: ['M8 10h30M8 18h22M8 26h16', 'M40 24a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'],
  // A tray.
  inbox: ['M8 26l8-16h32l8 16v14H8z', 'M8 26h14l3 5h14l3-5h14'],
};

const ACCENT: Readonly<Record<EmptyArt, string>> = {
  // Where a new position would open.
  positions: 'M54 6v10M49 11h10',
  // The resting order's level.
  orders: 'M6 16h52',
  // The total under the sheet.
  history: 'M22 44h20',
  // The level the bell watches.
  alerts: 'M4 14h10M50 14h10',
  // The lens's handle.
  search: 'M47 40l9 9',
  // What would arrive.
  inbox: 'M32 2v14M27 11l5 5 5-5',
};

export function EmptyArtwork({ art }: { art: EmptyArt }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 64 52"
      className="tp-draw mb-2 h-12 w-16 overflow-visible"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {MUTED[art].map((d, index) => (
        <path
          key={index}
          d={d}
          pathLength={1}
          className="stroke-terminal-muted"
          strokeOpacity={0.55}
          strokeWidth={1.6}
          style={{ animationDelay: `${index * 90}ms` }}
        />
      ))}
      <path
        d={ACCENT[art]}
        pathLength={1}
        className="stroke-terminal-accent"
        strokeWidth={1.9}
        style={{ animationDelay: `${MUTED[art].length * 90 + 60}ms` }}
      />
    </svg>
  );
}
