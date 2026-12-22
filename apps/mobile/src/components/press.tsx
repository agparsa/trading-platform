import React, { useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { useReducedMotion } from '../lib/use-reduced-motion';

const NATIVE = Platform.OS !== 'web';

interface PressAnswer {
  readonly scale: Animated.Value;
  readonly spread: Animated.Value;
  readonly fade: Animated.Value;
  /** Where the thumb landed, and how far its ring must reach to cover the control. */
  readonly spot: { x: number; y: number; reach: number } | null;
  onPressIn(event: GestureResponderEvent): void;
  onPressOut(): void;
  onLayout(event: { nativeEvent: { layout: { width: number; height: number } } }): void;
}

/**
 * How a control answers a thumb: it gives a little and springs back, and light
 * spreads across it from the point that was touched. One answer for every
 * filled control in the app. Nothing moves for anyone who asked for less
 * motion.
 *
 * The control's contents must not take the touch (`pointerEvents="none"`), or
 * the point would be measured from a word inside it.
 */
export function usePress(): PressAnswer {
  const still = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const spread = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const box = useRef({ width: 0, height: 0 });
  const [spot, setSpot] = useState<PressAnswer['spot']>(null);
  return {
    scale,
    spread,
    fade,
    spot,
    onPressIn: (event) => {
      if (still) return;
      const { width, height } = box.current;
      // A press from a keyboard or a screen reader has no point: the middle.
      const x = Number.isFinite(event.nativeEvent.locationX)
        ? event.nativeEvent.locationX
        : width / 2;
      const y = Number.isFinite(event.nativeEvent.locationY)
        ? event.nativeEvent.locationY
        : height / 2;
      setSpot({ x, y, reach: Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) });
      spread.setValue(0.1);
      fade.setValue(1);
      Animated.parallel([
        Animated.spring(scale, {
          toValue: 0.97,
          speed: 50,
          bounciness: 0,
          useNativeDriver: NATIVE,
        }),
        Animated.timing(spread, {
          toValue: 1,
          duration: 380,
          easing: Easing.out(Easing.quad),
          useNativeDriver: NATIVE,
        }),
      ]).start();
    },
    onPressOut: () => {
      if (still) return;
      Animated.parallel([
        Animated.spring(scale, {
          toValue: 1,
          speed: 20,
          bounciness: 10,
          useNativeDriver: NATIVE,
        }),
        Animated.timing(fade, {
          toValue: 0,
          duration: 320,
          delay: 60,
          useNativeDriver: NATIVE,
        }),
      ]).start();
    },
    onLayout: (event) => {
      box.current = event.nativeEvent.layout;
    },
  };
}

/** The light a press sends across a control, clipped by the control itself. */
export function PressLight({
  press,
  colour = 'rgba(255,255,255,0.26)',
}: {
  press: PressAnswer;
  colour?: string;
}): React.ReactElement | null {
  const { spot } = press;
  if (spot === null) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View
        style={{
          position: 'absolute',
          left: spot.x - spot.reach,
          top: spot.y - spot.reach,
          width: spot.reach * 2,
          height: spot.reach * 2,
          borderRadius: spot.reach,
          backgroundColor: colour,
          opacity: press.fade,
          transform: [{ scale: press.spread }],
        }}
      />
    </View>
  );
}
