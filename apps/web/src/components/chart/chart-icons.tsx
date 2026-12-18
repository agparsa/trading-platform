/**
 * The chart's tool icons, drawn for it: thin strokes on a 24-unit grid, in
 * the current colour, as TradingView draws its toolbars. Decorative — every
 * button that shows one carries its own name.
 */

export type ChartIconName =
  | 'cursor'
  | 'trend'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'rect'
  | 'fib'
  | 'measure'
  | 'eye'
  | 'eye-off'
  | 'trash'
  | 'candles'
  | 'bars'
  | 'line'
  | 'area'
  | 'studies'
  | 'camera'
  | 'expand'
  | 'collapse'
  | 'chevron'
  | 'clock';

const PATHS: Readonly<Record<ChartIconName, React.ReactNode>> = {
  cursor: (
    <>
      <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  trend: (
    <>
      <path d="M5.5 18.5 18.5 5.5" />
      <circle cx="5" cy="19" r="1.8" />
      <circle cx="19" cy="5" r="1.8" />
    </>
  ),
  ray: (
    <>
      <path d="M5.5 18.5 21 3" />
      <circle cx="5" cy="19" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
    </>
  ),
  hline: (
    <>
      <path d="M3 12h18" />
      <circle cx="12" cy="12" r="1.8" />
    </>
  ),
  vline: (
    <>
      <path d="M12 3v18" />
      <circle cx="12" cy="12" r="1.8" />
    </>
  ),
  rect: (
    <>
      <rect x="5" y="7" width="14" height="10" rx="1" />
      <circle cx="5" cy="7" r="1.6" />
      <circle cx="19" cy="17" r="1.6" />
    </>
  ),
  fib: (
    <>
      <path d="M3 5h18M3 9.5h18M3 14h18M3 19h18" strokeDasharray="0" />
      <path d="M6 19 18 5" strokeDasharray="2 2" />
    </>
  ),
  measure: (
    <>
      <path d="M4 16.5 16.5 4l3.5 3.5L7.5 20z" />
      <path d="m8 12.5 1.5 1.5M10.5 10l1.5 1.5M13 7.5l1.5 1.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M2.5 12S6 5.5 12 5.5c1.7 0 3.2.5 4.5 1.2M21.5 12S18 18.5 12 18.5c-1.7 0-3.2-.5-4.5-1.2" />
      <path d="M4 20 20 4" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5" />
      <path d="M10 10.5v6M14 10.5v6" />
    </>
  ),
  candles: (
    <>
      <path d="M8 3.5v3M8 16.5v4M16 5v3M16 17.5V21" />
      <rect x="5.5" y="6.5" width="5" height="10" rx="0.8" />
      <rect x="13.5" y="8" width="5" height="9.5" rx="0.8" fill="currentColor" />
    </>
  ),
  bars: (
    <>
      <path d="M8 4v16M5 8h3M8 16h3M16 6v14M13 9h3M16 17h3" />
    </>
  ),
  line: <path d="m3 17 5-6 4 3 4-7 5 5" />,
  area: (
    <>
      <path d="m3 15 5-5 4 3 4-6 5 4" />
      <path d="M3 15l5-5 4 3 4-6 5 4V20H3z" fill="currentColor" fillOpacity="0.18" stroke="none" />
    </>
  ),
  studies: (
    <>
      <path d="M3 18c3-1 4-9 7-9s3.5 6 6 6 3.5-5 5-6" />
      <path d="M3 8.5c3 .5 5 3 9 3s6.5-3.5 9-4" strokeDasharray="2 2.2" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z" />
      <circle cx="12" cy="13" r="3.2" />
    </>
  ),
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  collapse: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  chevron: <path d="m7 10 5 5 5-5" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
};

export function ChartIcon({ name, size = 18 }: { name: ChartIconName; size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {PATHS[name]}
    </svg>
  );
}
