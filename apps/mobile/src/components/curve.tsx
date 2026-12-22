import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { theme } from '../lib/theme';
import { useReducedMotion } from '../lib/use-reduced-motion';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * A result building up over time, on the stage: one line from nothing to
 * where it stands, over the level it started at. It draws itself once when it
 * arrives, and is simply there for anyone who asked for less motion. The sum
 * it ends on is written above it.
 */
export function Curve({
  points,
  width,
  height,
  colour,
}: {
  points: readonly number[];
  width: number;
  height: number;
  colour: string;
}): React.ReactElement | null {
  const still = useReducedMotion();
  const draw = useRef(new Animated.Value(still ? 1 : 0)).current;
  const signature = `${points.length}:${points.at(-1) ?? 0}`;
  useEffect(() => {
    if (still) {
      draw.setValue(1);
      return;
    }
    draw.setValue(0);
    Animated.timing(draw, {
      toValue: 1,
      duration: 1100,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [draw, signature, still]);

  if (points.length < 2 || width <= 0) return null;
  const top = Math.max(...points, 0);
  const foot = Math.min(...points, 0);
  const span = top - foot || 1;
  const inset = 3;
  const y = (value: number) => inset + (height - inset * 2) * (1 - (value - foot) / span);
  const x = (index: number) => (index / (points.length - 1)) * width;
  let length = 0;
  const line = points
    .map((value, index) => {
      if (index > 0) {
        const before = points[index - 1] ?? 0;
        length += Math.hypot(x(index) - x(index - 1), y(value) - y(before));
      }
      return `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
    })
    .join(' ');
  const zero = y(0);
  return (
    <Svg width={width} height={height} accessibilityElementsHidden>
      <Defs>
        <LinearGradient id="curveFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={colour} stopOpacity="0.28" />
          <Stop offset="1" stopColor={colour} stopOpacity="0" />
        </LinearGradient>
      </Defs>
      <Line
        x1={0}
        x2={width}
        y1={zero}
        y2={zero}
        stroke={theme.colors.inkRule}
        strokeWidth={1}
        strokeDasharray="3 4"
      />
      <AnimatedPath
        d={`${line} L${width} ${zero.toFixed(1)} L0 ${zero.toFixed(1)} Z`}
        fill="url(#curveFill)"
        opacity={draw.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 0, 1] })}
      />
      <AnimatedPath
        d={line}
        stroke={colour}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        strokeDasharray={`${length} ${length}`}
        strokeDashoffset={draw.interpolate({ inputRange: [0, 1], outputRange: [length, 0] })}
      />
    </Svg>
  );
}
