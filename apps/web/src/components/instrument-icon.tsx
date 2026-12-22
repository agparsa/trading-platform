'use client';

import { useId, type ReactElement } from 'react';
import { iconFor } from '@/lib/instrument-marks';

/**
 * An instrument's icon, drawn as SVG with no image files: a currency is its
 * country's flag, simplified to read at 16 pixels, in a round disc; a metal or
 * a coin is a minted disc with a sheen and its symbol struck into it. A pair
 * is two discs, the base in front, cut out of the quote by a thin ring so the
 * two never blur into one shape. Currencies without a flag here fall back to
 * their symbol on a coloured disc. Decorative: the code beside it is what a
 * screen reader reads.
 *
 * Flags are public-domain national symbols, drawn here in simplified form;
 * coin glyphs are Unicode currency signs, not any project's logo.
 */
export function InstrumentIcon({ code, size = 20 }: { code: string; size?: number }) {
  const id = useId().replace(/:/g, '');
  const discs = iconFor(code);
  const upper = code.trim().toUpperCase();
  const base = upper.slice(0, 3);
  const quote = upper.length === 6 ? upper.slice(3, 6) : '';
  const pair = discs.length === 2;

  // Everything is drawn on a 24-unit grid and scaled; one disc is 24 across,
  // a pair is two 17-unit discs overlapping on a 30 by 24 field.
  const width = pair ? 30 : 24;
  const r = pair ? 8.5 : 12;
  const front = pair ? { cx: 9.5, cy: 9.5 } : { cx: 12, cy: 12 };
  const back = { cx: 20.5, cy: 14.5 };

  const disc = (
    which: 'a' | 'b',
    currency: string,
    fallback: { glyph: string; fill: string },
    at: { cx: number; cy: number },
  ): ReactElement => {
    const flag = FLAGS[currency];
    const clip = `${id}-${which}`;
    return (
      <g>
        <clipPath id={clip}>
          <circle cx={at.cx} cy={at.cy} r={r} />
        </clipPath>
        <g clipPath={`url(#${clip})`}>
          {flag !== undefined ? (
            <g transform={`translate(${at.cx - r} ${at.cy - r}) scale(${(2 * r) / 24})`}>{flag}</g>
          ) : (
            <Coin id={`${clip}-c`} at={at} r={r} fill={fallback.fill} glyph={fallback.glyph} />
          )}
        </g>
        <circle
          cx={at.cx}
          cy={at.cy}
          r={r - 0.4}
          fill="none"
          stroke="rgba(0,0,0,0.28)"
          strokeWidth={0.8}
        />
      </g>
    );
  };

  return (
    <svg
      aria-hidden
      width={(size * width) / 24}
      height={size}
      viewBox={`0 0 ${width} 24`}
      className="shrink-0"
      data-testid="instrument-icon"
    >
      {pair ? (
        <>
          <mask id={`${id}-cut`}>
            <rect width={width} height={24} fill="#fff" />
            <circle cx={front.cx} cy={front.cy} r={r + 1.6} fill="#000" />
          </mask>
          <g mask={`url(#${id}-cut)`}>{disc('b', quote, discs[1]!, back)}</g>
          {disc('a', base, discs[0]!, front)}
        </>
      ) : (
        disc('a', '', discs[0]!, front)
      )}
    </svg>
  );
}

/**
 * A struck coin: the colour as a radial gradient lit from the upper left, a
 * raised rim, and the symbol in white with a faint shadow under it.
 */
function Coin({
  id,
  at,
  r,
  fill,
  glyph,
}: {
  id: string;
  at: { cx: number; cy: number };
  r: number;
  fill: string;
  glyph: string;
}) {
  const size = glyph.length > 1 ? r * 0.82 : r * 1.12;
  return (
    <g>
      <radialGradient id={id} cx="0.32" cy="0.28" r="0.85">
        <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
        <stop offset="0.35" stopColor={fill} stopOpacity="1" />
        <stop offset="1" stopColor={fill} stopOpacity="1" />
      </radialGradient>
      <circle cx={at.cx} cy={at.cy} r={r} fill={fill} />
      <circle cx={at.cx} cy={at.cy} r={r} fill={`url(#${id})`} />
      <circle
        cx={at.cx}
        cy={at.cy}
        r={r * 0.78}
        fill="none"
        stroke="#fff"
        strokeOpacity={0.28}
        strokeWidth={r * 0.08}
      />
      <text
        x={at.cx}
        y={at.cy + r * 0.04}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={size}
        fontWeight={700}
        fill="#fff"
        style={{ paintOrder: 'stroke' }}
        stroke="rgba(0,0,0,0.25)"
        strokeWidth={r * 0.06}
        fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
      >
        {glyph}
      </text>
    </g>
  );
}

/** A five-pointed star of outer radius `r` at (x, y). */
function star(x: number, y: number, r: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.42;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    points.push(
      `${(x + radius * Math.cos(angle)).toFixed(2)},${(y + radius * Math.sin(angle)).toFixed(2)}`,
    );
  }
  return points.join(' ');
}

/** The Union flag, simplified, filling a w by h box at the origin. */
function union(w: number, h: number): ReactElement {
  return (
    <g>
      <rect width={w} height={h} fill="#1d3f8f" />
      <path d={`M0 0L${w} ${h}M${w} 0L0 ${h}`} stroke="#fff" strokeWidth={h * 0.2} />
      <path d={`M0 0L${w} ${h}M${w} 0L0 ${h}`} stroke="#c8102e" strokeWidth={h * 0.07} />
      <path d={`M${w / 2} 0V${h}M0 ${h / 2}H${w}`} stroke="#fff" strokeWidth={h * 0.32} />
      <path d={`M${w / 2} 0V${h}M0 ${h / 2}H${w}`} stroke="#c8102e" strokeWidth={h * 0.18} />
    </g>
  );
}

/** Flags on a 24 by 24 field, clipped to a disc by the caller. */
const FLAGS: Readonly<Record<string, ReactElement>> = {
  USD: (
    <g>
      <rect width={24} height={24} fill="#fff" />
      {[0, 2, 4, 6, 8, 10, 12].map((i) => (
        <rect key={i} y={(i * 24) / 13} width={24} height={24 / 13} fill="#b22234" />
      ))}
      <rect width={11} height={(7 * 24) / 13} fill="#3c3b6e" />
      {[
        [2.5, 2.4],
        [6, 2.4],
        [9, 2.4],
        [4.2, 5.2],
        [7.6, 5.2],
        [2.5, 8],
        [6, 8],
        [9, 8],
        [4.2, 10.8],
        [7.6, 10.8],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={0.7} fill="#fff" />
      ))}
    </g>
  ),
  EUR: (
    <g>
      <rect width={24} height={24} fill="#1f4bb4" />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i * Math.PI) / 6;
        return (
          <polygon
            key={i}
            points={star(12 + 6.6 * Math.cos(a), 12 + 6.6 * Math.sin(a), 1.25)}
            fill="#ffcc00"
          />
        );
      })}
    </g>
  ),
  GBP: union(24, 24),
  JPY: (
    <g>
      <rect width={24} height={24} fill="#fff" />
      <circle cx={12} cy={12} r={6.2} fill="#bc002d" />
    </g>
  ),
  CHF: (
    <g>
      <rect width={24} height={24} fill="#da291c" />
      <path d="M10 5.5h4v4.5h4.5v4H14v4.5h-4V14H5.5v-4H10z" fill="#fff" />
    </g>
  ),
  CAD: (
    <g>
      <rect width={24} height={24} fill="#fff" />
      <rect width={6} height={24} fill="#d52b1e" />
      <rect x={18} width={6} height={24} fill="#d52b1e" />
      <path
        d="M12 5.5l1.1 2.3 1.7-.6-.6 3.2 1.9-1.6.5 1.3 1.6-.3-.6 1.9.9.5-3 2.5.4 1.4-2.8-.4V18h-.8v-2.6l-2.8.4.4-1.4-3-2.5.9-.5-.6-1.9 1.6.3.5-1.3 1.9 1.6-.6-3.2 1.7.6z"
        fill="#d52b1e"
      />
    </g>
  ),
  AUD: (
    <g>
      <rect width={24} height={24} fill="#012169" />
      <g transform="translate(0 0)">{union(12, 12)}</g>
      <polygon points={star(6, 18, 2.6)} fill="#fff" />
      <polygon points={star(18, 7, 1.4)} fill="#fff" />
      <polygon points={star(15, 12, 1.4)} fill="#fff" />
      <polygon points={star(20, 13, 1.4)} fill="#fff" />
      <polygon points={star(18, 19, 1.6)} fill="#fff" />
    </g>
  ),
  NZD: (
    <g>
      <rect width={24} height={24} fill="#012169" />
      {union(12, 12)}
      {[
        [18, 6.5, 1.7],
        [15, 12, 1.6],
        [20.5, 11.5, 1.5],
        [18, 18.5, 1.9],
      ].map(([x, y, r], i) => (
        <polygon key={i} points={star(x!, y!, r!)} fill="#c8102e" stroke="#fff" strokeWidth={0.5} />
      ))}
    </g>
  ),
  CNY: (
    <g>
      <rect width={24} height={24} fill="#de2910" />
      <polygon points={star(7.5, 8, 3.4)} fill="#ffde00" />
      {[
        [13, 4],
        [15.5, 7],
        [15.5, 11],
        [13, 14],
      ].map(([x, y], i) => (
        <polygon key={i} points={star(x!, y!, 1.1)} fill="#ffde00" />
      ))}
    </g>
  ),
  SEK: (
    <g>
      <rect width={24} height={24} fill="#006aa7" />
      <path d="M7 0v24M0 12h24" stroke="#fecc00" strokeWidth={4} />
    </g>
  ),
  NOK: (
    <g>
      <rect width={24} height={24} fill="#ba0c2f" />
      <path d="M8 0v24M0 12h24" stroke="#fff" strokeWidth={6} />
      <path d="M8 0v24M0 12h24" stroke="#00205b" strokeWidth={3} />
    </g>
  ),
  TRY: (
    <g>
      <rect width={24} height={24} fill="#e30a17" />
      <circle cx={10} cy={12} r={5.5} fill="#fff" />
      <circle cx={11.4} cy={12} r={4.4} fill="#e30a17" />
      <polygon points={star(16.5, 12, 2.2)} fill="#fff" />
    </g>
  ),
};

/** An instrument as tables show it: its mark, then its code. */
export function SymbolMark({ code, size = 16 }: { code: string; size?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap align-middle">
      <InstrumentIcon code={code} size={size} />
      <span className="font-semibold text-terminal-text">{code}</span>
    </span>
  );
}
