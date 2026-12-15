import React, { useId } from 'react';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  Mask,
  Path,
  Polygon,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { instrumentMark } from '../lib/instrument-mark';

/**
 * An instrument's mark, the same drawing as the web's (`apps/web/src/
 * components/instrument-icon.tsx`): a currency is its country's flag, simplified
 * to read at 20 pixels, in a disc; a metal or a coin is a struck disc with a
 * sheen and its symbol. A pair is two discs on the diagonal, the base in
 * front, cut out of the quote by a thin ring.
 *
 * Drawn rather than taken from emoji: emoji flags look different on every
 * phone maker's font, and some Android builds draw them as two letters.
 * Flags are public-domain national symbols in simplified form; coin glyphs
 * are Unicode currency signs, not any project's logo.
 */
export function InstrumentArt({ code, size }: { code: string; size: number }): React.ReactElement {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const upper = code.toUpperCase();
  const base = upper.slice(0, 3);
  const quote = upper.slice(3, 6);
  const mark = instrumentMark(code);
  const pair = mark.family === 'fx' && FLAGS[base] !== undefined && FLAGS[quote] !== undefined;

  // A 30-unit square: one disc fills it, a pair is two 19-unit discs.
  const r = pair ? 9.5 : 15;
  const front = pair ? { x: 11, y: 11 } : { x: 15, y: 15 };
  const back = { x: 19.5, y: 19.5 };

  const disc = (
    key: string,
    flag: React.ReactElement | undefined,
    at: { x: number; y: number },
  ) => (
    <G key={key}>
      <Defs>
        <ClipPath id={`${id}${key}`}>
          <Circle cx={at.x} cy={at.y} r={r} />
        </ClipPath>
        <RadialGradient id={`${id}${key}s`} cx="0.32" cy="0.28" r="0.85">
          <Stop offset="0" stopColor="#ffffff" stopOpacity="0.45" />
          <Stop offset="0.35" stopColor={mark.color} stopOpacity="1" />
          <Stop offset="1" stopColor={mark.color} stopOpacity="1" />
        </RadialGradient>
      </Defs>
      <G clipPath={`url(#${id}${key})`}>
        {flag !== undefined ? (
          <G transform={`translate(${at.x - r} ${at.y - r}) scale(${(2 * r) / 24})`}>{flag}</G>
        ) : (
          <G>
            <Circle cx={at.x} cy={at.y} r={r} fill={`url(#${id}${key}s)`} />
            <Circle
              cx={at.x}
              cy={at.y}
              r={r * 0.78}
              fill="none"
              stroke="#ffffff"
              strokeOpacity={0.28}
              strokeWidth={r * 0.08}
            />
            <SvgText
              x={at.x}
              y={at.y + r * (mark.glyph.length > 1 ? 0.3 : 0.38)}
              textAnchor="middle"
              fontSize={mark.glyph.length > 1 ? r * 0.82 : r * 1.08}
              fontWeight="700"
              fill="#ffffff"
            >
              {mark.glyph}
            </SvgText>
          </G>
        )}
      </G>
      <Circle
        cx={at.x}
        cy={at.y}
        r={r - 0.4}
        fill="none"
        stroke="#000000"
        strokeOpacity={0.28}
        strokeWidth={0.8}
      />
    </G>
  );

  return (
    <Svg width={size} height={size} viewBox="0 0 30 30">
      {pair ? (
        <>
          <Defs>
            <Mask id={`${id}cut`}>
              <Rect width={30} height={30} fill="#ffffff" />
              <Circle cx={front.x} cy={front.y} r={r + 1.6} fill="#000000" />
            </Mask>
          </Defs>
          <G mask={`url(#${id}cut)`}>{disc('b', FLAGS[quote], back)}</G>
          {disc('a', FLAGS[base], front)}
        </>
      ) : (
        disc('a', undefined, front)
      )}
    </Svg>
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

function union(w: number, h: number): React.ReactElement {
  return (
    <G>
      <Rect width={w} height={h} fill="#1d3f8f" />
      <Path d={`M0 0L${w} ${h}M${w} 0L0 ${h}`} stroke="#ffffff" strokeWidth={h * 0.2} />
      <Path d={`M0 0L${w} ${h}M${w} 0L0 ${h}`} stroke="#c8102e" strokeWidth={h * 0.07} />
      <Path d={`M${w / 2} 0V${h}M0 ${h / 2}H${w}`} stroke="#ffffff" strokeWidth={h * 0.32} />
      <Path d={`M${w / 2} 0V${h}M0 ${h / 2}H${w}`} stroke="#c8102e" strokeWidth={h * 0.18} />
    </G>
  );
}

const USA_STARS: ReadonlyArray<readonly [number, number]> = [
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
];

/** Flags on a 24 by 24 field; the disc clips them. */
const FLAGS: Readonly<Record<string, React.ReactElement>> = {
  USD: (
    <G>
      <Rect width={24} height={24} fill="#ffffff" />
      {[0, 2, 4, 6, 8, 10, 12].map((i) => (
        <Rect key={i} y={(i * 24) / 13} width={24} height={24 / 13} fill="#b22234" />
      ))}
      <Rect width={11} height={(7 * 24) / 13} fill="#3c3b6e" />
      {USA_STARS.map(([x, y], i) => (
        <Circle key={i} cx={x} cy={y} r={0.7} fill="#ffffff" />
      ))}
    </G>
  ),
  EUR: (
    <G>
      <Rect width={24} height={24} fill="#1f4bb4" />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i * Math.PI) / 6;
        return (
          <Polygon
            key={i}
            points={star(12 + 6.6 * Math.cos(a), 12 + 6.6 * Math.sin(a), 1.25)}
            fill="#ffcc00"
          />
        );
      })}
    </G>
  ),
  GBP: union(24, 24),
  JPY: (
    <G>
      <Rect width={24} height={24} fill="#ffffff" />
      <Circle cx={12} cy={12} r={6.2} fill="#bc002d" />
    </G>
  ),
  CHF: (
    <G>
      <Rect width={24} height={24} fill="#da291c" />
      <Path d="M10 5.5h4v4.5h4.5v4H14v4.5h-4V14H5.5v-4H10z" fill="#ffffff" />
    </G>
  ),
  CAD: (
    <G>
      <Rect width={24} height={24} fill="#ffffff" />
      <Rect width={6} height={24} fill="#d52b1e" />
      <Rect x={18} width={6} height={24} fill="#d52b1e" />
      <Path
        d="M12 5.5l1.1 2.3 1.7-.6-.6 3.2 1.9-1.6.5 1.3 1.6-.3-.6 1.9.9.5-3 2.5.4 1.4-2.8-.4V18h-.8v-2.6l-2.8.4.4-1.4-3-2.5.9-.5-.6-1.9 1.6.3.5-1.3 1.9 1.6-.6-3.2 1.7.6z"
        fill="#d52b1e"
      />
    </G>
  ),
  AUD: (
    <G>
      <Rect width={24} height={24} fill="#012169" />
      {union(12, 12)}
      <Polygon points={star(6, 18, 2.6)} fill="#ffffff" />
      <Polygon points={star(18, 7, 1.4)} fill="#ffffff" />
      <Polygon points={star(15, 12, 1.4)} fill="#ffffff" />
      <Polygon points={star(20, 13, 1.4)} fill="#ffffff" />
      <Polygon points={star(18, 19, 1.6)} fill="#ffffff" />
    </G>
  ),
  NZD: (
    <G>
      <Rect width={24} height={24} fill="#012169" />
      {union(12, 12)}
      <Polygon points={star(18, 6.5, 1.7)} fill="#c8102e" stroke="#ffffff" strokeWidth={0.5} />
      <Polygon points={star(15, 12, 1.6)} fill="#c8102e" stroke="#ffffff" strokeWidth={0.5} />
      <Polygon points={star(20.5, 11.5, 1.5)} fill="#c8102e" stroke="#ffffff" strokeWidth={0.5} />
      <Polygon points={star(18, 18.5, 1.9)} fill="#c8102e" stroke="#ffffff" strokeWidth={0.5} />
    </G>
  ),
};
