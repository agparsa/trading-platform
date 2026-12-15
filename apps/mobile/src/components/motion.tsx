import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from '../lib/use-reduced-motion';

const native = Platform.OS !== 'web';

/**
 * Fades and rises into place once, after `delay` ms. With reduce-motion on it
 * is simply there.
 */
export function Entrance({
  delay = 0,
  distance = 16,
  style,
  children,
}: {
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) {
      progress.setValue(1);
      return;
    }
    Animated.timing(progress, {
      toValue: 1,
      duration: 520,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: native,
    }).start();
  }, [progress, delay, still]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [
            {
              translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Springs in from smaller, once — for a mark. */
export function PopIn({
  delay = 0,
  children,
}: {
  delay?: number;
  children: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const scale = useRef(new Animated.Value(still ? 1 : 0.6)).current;
  const opacity = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) return;
    Animated.parallel([
      Animated.spring(scale, {
        toValue: 1,
        friction: 5,
        tension: 70,
        delay,
        useNativeDriver: native,
      }),
      Animated.timing(opacity, { toValue: 1, duration: 300, delay, useNativeDriver: native }),
    ]).start();
  }, [scale, opacity, delay, still]);
  return <Animated.View style={{ opacity, transform: [{ scale }] }}>{children}</Animated.View>;
}

/**
 * A slow, endless drift — for decoration in the background. `dx`/`dy` is how
 * far it wanders, `period` how long one way takes.
 */
export function Drift({
  dx = 0,
  dy = 10,
  period = 4000,
  style,
  children,
}: {
  dx?: number;
  dy?: number;
  period?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(phase, {
          toValue: 1,
          duration: period,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
        Animated.timing(phase, {
          toValue: 0,
          duration: period,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, period, still]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        style,
        {
          transform: [
            { translateX: phase.interpolate({ inputRange: [0, 1], outputRange: [-dx, dx] }) },
            { translateY: phase.interpolate({ inputRange: [0, 1], outputRange: [-dy, dy] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
