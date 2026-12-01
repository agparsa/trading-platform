import React from 'react';
import Svg, { Defs, LinearGradient, Line, Path, Rect, Stop } from 'react-native-svg';
import { theme } from '../lib/theme';

/**
 * Decoration behind the sign-in mark: a few candles rising under a glowing
 * line. A drawing, not a chart — no axis, no figures, nothing that reads as a
 * price — so it cannot be mistaken for market data.
 */
const CANDLES: ReadonlyArray<[x: number, open: number, close: number, high: number, low: number]> =
  [
    [18, 150, 132, 124, 158],
    [42, 134, 142, 128, 150],
    [66, 140, 118, 110, 146],
    [90, 120, 126, 112, 134],
    [114, 124, 100, 92, 130],
    [138, 102, 110, 94, 116],
    [162, 108, 82, 74, 114],
    [186, 84, 90, 76, 98],
    [210, 88, 62, 52, 94],
    [234, 64, 70, 56, 78],
    [258, 68, 44, 34, 74],
    [282, 46, 30, 20, 52],
  ];

export function HeroArt({
  width = 320,
  height = 180,
}: {
  width?: number;
  height?: number;
}): React.ReactElement {
  const up = theme.colors.positive;
  const down = theme.colors.negative;
  return (
    <Svg
      width={width}
      height={height}
      viewBox="0 0 300 180"
      accessibilityElementsHidden
      opacity={0.35}
    >
      <Defs>
        <LinearGradient id="glow" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={theme.colors.accent} stopOpacity="0" />
          <Stop offset="1" stopColor={theme.colors.profit} stopOpacity="1" />
        </LinearGradient>
      </Defs>
      {CANDLES.map(([x, open, close, high, low]) => {
        const rising = close < open;
        const color = rising ? up : down;
        return (
          <React.Fragment key={x}>
            <Line x1={x} x2={x} y1={high} y2={low} stroke={color} strokeWidth={1.5} />
            <Rect
              x={x - 6}
              y={Math.min(open, close)}
              width={12}
              height={Math.max(3, Math.abs(open - close))}
              rx={2}
              fill={color}
            />
          </React.Fragment>
        );
      })}
      <Path
        d="M6 156 C 60 140, 90 120, 130 106 S 210 70, 296 22"
        stroke="url(#glow)"
        strokeWidth={3}
        fill="none"
        strokeLinecap="round"
      />
    </Svg>
  );
}
