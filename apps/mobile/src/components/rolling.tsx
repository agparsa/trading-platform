import React, { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { useReducedMotion } from '../lib/use-reduced-motion';

const NATIVE = Platform.OS !== 'web';

/**
 * A figure whose digits roll when they change: the old digit leaves one way
 * and the new one arrives from the other, up for a rise and down for a fall.
 *
 * Only the two figures the server sent are ever drawn. Nothing is counted
 * through on the way — a balance the account never had is not shown, however
 * briefly. Digits that did not change do not move, so the eye goes to the ones
 * that did. For the one large figure on a screen's stage, not for lists.
 */
export function RollingFigure({
  value,
  style,
  size,
  direction = 'up',
}: {
  /** The figure as it is written: `99,997.61`. */
  value: string;
  style: TextStyle;
  size: number;
  direction?: 'up' | 'down';
}): React.ReactElement {
  const height = Math.round(size * 1.2);
  const text: TextStyle = { ...style, fontSize: size, lineHeight: height };
  const characters = [...value];
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={value}
      style={{ flexDirection: 'row', height }}
    >
      {characters.map((character, index) => (
        // Counted from the right: a figure that gains a digit keeps its cents.
        <Digit
          key={characters.length - index}
          character={character}
          height={height}
          style={text}
          direction={direction}
        />
      ))}
    </View>
  );
}

function Digit({
  character,
  height,
  style,
  direction,
}: {
  character: string;
  height: number;
  style: TextStyle;
  direction: 'up' | 'down';
}): React.ReactElement {
  const still = useReducedMotion();
  const [shown, setShown] = useState({ now: character, before: character });
  const roll = useRef(new Animated.Value(1)).current;
  // Before paint, so the new digit is never seen in place and then jumping.
  useLayoutEffect(() => {
    if (character === shown.now) return;
    setShown({ now: character, before: shown.now });
    if (still) return;
    roll.setValue(0);
    Animated.timing(roll, {
      toValue: 1,
      duration: 320,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: NATIVE,
    }).start();
  }, [character, roll, shown.now, still]);

  const from = direction === 'up' ? height : -height;
  return (
    <View
      style={{ height, overflow: 'hidden' }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <Animated.View
        style={{
          transform: [
            { translateY: roll.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) },
          ],
        }}
      >
        <Text style={style}>{shown.now}</Text>
      </Animated.View>
      {still || shown.before === shown.now ? null : (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: roll.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 0, 0] }),
              transform: [
                { translateY: roll.interpolate({ inputRange: [0, 1], outputRange: [0, -from] }) },
              ],
            },
          ]}
        >
          <Text style={style}>{shown.before}</Text>
        </Animated.View>
      )}
    </View>
  );
}
