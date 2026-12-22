import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { ringArc, ringPoint } from '../lib/shapes';
import { theme } from '../lib/theme';
import { useReducedMotion } from '../lib/use-reduced-motion';

const NATIVE = Platform.OS !== 'web';
const AnimatedPath = Animated.createAnimatedComponent(Path);

/** The mark's own colours, along its arc. For the mark and what waits on it. */
function MarkGradient({ id }: { id: string }): React.ReactElement {
  return (
    <LinearGradient id={id} x1="0.1" y1="0.9" x2="0.9" y2="0.1">
      <Stop offset="0" stopColor="#4F8CFF" />
      <Stop offset="0.38" stopColor="#A28BFF" />
      <Stop offset="0.72" stopColor="#FF6B6B" />
      <Stop offset="1" stopColor="#FFB84D" />
    </LinearGradient>
  );
}

/**
 * The mark's G as a gauge: the arc fills from the letter's bar round to where
 * its arrow leaves. Every "how much of it" in the app is this one shape — the
 * margin level, the share of trades won, how protected an account is.
 *
 * `share` is 0 to 1 and is only ever drawn; the figure it stands for is
 * written beside or inside it by whoever draws the ring. It sweeps from where
 * it was to where it is, and is simply there for anyone who asked for less
 * motion.
 */
export function Ring({
  size,
  share,
  colour,
  track = theme.colors.inkRaised,
  stroke = Math.max(4, Math.round(size * 0.11)),
  marks = [],
  children,
}: {
  size: number;
  /** `null` draws the track alone: nothing to measure. */
  share: number | null;
  /** The mark's own colours when left out. */
  colour?: string;
  track?: string;
  stroke?: number;
  /** Lines across the track: a margin call, a stop-out. */
  marks?: ReadonlyArray<{ at: number; colour: string }>;
  children?: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const { path, length } = ringArc(size, stroke);
  const target = share === null ? 0 : Math.min(Math.max(share, 0), 1);
  const at = useRef(new Animated.Value(still ? target : 0)).current;
  useEffect(() => {
    if (still) {
      at.setValue(target);
      return;
    }
    Animated.timing(at, {
      toValue: target,
      duration: 900,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [at, still, target]);

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg
        width={size}
        height={size}
        style={{ position: 'absolute' }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Defs>
          <MarkGradient id="ringMark" />
        </Defs>
        <Path d={path} stroke={track} strokeWidth={stroke} strokeLinecap="round" fill="none" />
        {target === 0 ? null : (
          <AnimatedPath
            d={path}
            stroke={colour ?? 'url(#ringMark)'}
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${length} ${length * 2}`}
            strokeDashoffset={at.interpolate({ inputRange: [0, 1], outputRange: [length, 0] })}
          />
        )}
        {marks.map((mark) => {
          const { x, y, degrees } = ringPoint(size, stroke, mark.at);
          const a = (degrees * Math.PI) / 180;
          const half = stroke / 2 + 1;
          return (
            <Line
              key={`${mark.at}:${mark.colour}`}
              x1={x - Math.cos(a) * half}
              y1={y - Math.sin(a) * half}
              x2={x + Math.cos(a) * half}
              y2={y + Math.sin(a) * half}
              stroke={mark.colour}
              strokeWidth={2}
            />
          );
        })}
      </Svg>
      {children}
    </View>
  );
}

/** Waiting: a length of the mark's arc going round. Still when motion is reduced. */
export function RingLoader({ size = 36 }: { size?: number }): React.ReactElement {
  const still = useReducedMotion();
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: NATIVE,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [still, turn]);
  const stroke = Math.max(3, Math.round(size * 0.12));
  const { path, length } = ringArc(size, stroke);
  return (
    <Animated.View
      accessibilityRole="progressbar"
      style={{
        width: size,
        height: size,
        transform: [
          { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
        ],
      }}
    >
      <Svg width={size} height={size}>
        <Defs>
          <MarkGradient id="loaderMark" />
        </Defs>
        <Path
          d={path}
          stroke="url(#loaderMark)"
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${length * 0.62} ${length}`}
        />
      </Svg>
    </Animated.View>
  );
}
