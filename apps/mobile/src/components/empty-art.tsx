import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { theme } from '../lib/theme';

/**
 * Small line drawings for empty lists, one per kind of emptiness — the same
 * drawings as the web's (`apps/web/src/components/empty-art.tsx`). Muted ink,
 * one stroke in the signal colour for what the next action would put there.
 * The strokes draw themselves in once when the list appears; with reduce
 * motion on they are simply there. Decorative: the sentence under it says the
 * same thing in words.
 */
export type EmptyArt = 'positions' | 'orders' | 'history' | 'alerts' | 'search' | 'inbox';

const MUTED: Readonly<Record<EmptyArt, readonly string[]>> = {
  positions: [
    'M6 42h52',
    'M14 14v24M11 20h6v12h-6z',
    'M30 8v24M27 12h6v14h-6z',
    'M46 18v20M43 22h6v10h-6z',
  ],
  orders: ['M6 42h52', 'M6 34l10-6 8 4 10-10 8 5 10-7 8 3'],
  history: ['M16 6h24l10 10v28H16z', 'M40 6v10h10', 'M22 24h20M22 31h20M22 38h12'],
  alerts: ['M20 32V22a12 12 0 0 1 24 0v10l4 5H16z', 'M28 41a4 4 0 0 0 8 0'],
  search: ['M8 10h30M8 18h22M8 26h16', 'M40 24a9 9 0 1 0 0 18 9 9 0 0 0 0-18z'],
  inbox: ['M8 26l8-16h32l8 16v14H8z', 'M8 26h14l3 5h14l3-5h14'],
};

const ACCENT: Readonly<Record<EmptyArt, string>> = {
  positions: 'M54 6v10M49 11h10',
  orders: 'M6 16h52',
  history: 'M22 44h20',
  alerts: 'M4 14h10M50 14h10',
  search: 'M47 40l9 9',
  inbox: 'M32 2v14M27 11l5 5 5-5',
};

const AnimatedPath = Animated.createAnimatedComponent(Path);
/** Longer than any stroke here, so one dash covers each whole path. */
const LENGTH = 160;

export function EmptyArtwork({ art }: { art: EmptyArt }): React.ReactElement {
  const still = useReducedMotion();
  const strokes = [...MUTED[art], ACCENT[art]];
  const progress = useRef(strokes.map(() => new Animated.Value(still ? 1 : 0))).current;

  useEffect(() => {
    if (still) {
      progress.forEach((value) => value.setValue(1));
      return;
    }
    Animated.stagger(
      90,
      progress.map((value) =>
        Animated.timing(value, {
          toValue: 1,
          duration: 700,
          easing: Easing.bezier(0.4, 0, 0.2, 1),
          useNativeDriver: false,
        }),
      ),
    ).start();
  }, [progress, still]);

  return (
    <Svg width={72} height={58} viewBox="0 0 64 52" style={{ overflow: 'visible' }}>
      {strokes.map((d, index) => {
        const accent = index === strokes.length - 1;
        return (
          <AnimatedPath
            key={index}
            d={d}
            fill="none"
            stroke={accent ? theme.colors.accent : theme.colors.textMuted}
            strokeOpacity={accent ? 1 : 0.55}
            strokeWidth={accent ? 1.9 : 1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={[LENGTH, LENGTH]}
            strokeDashoffset={progress[index]!.interpolate({
              inputRange: [0, 1],
              outputRange: [LENGTH, 0],
            })}
          />
        );
      })}
    </Svg>
  );
}
