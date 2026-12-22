import React, { useEffect, useRef, useState } from 'react';
import { groupDigits } from '../lib/format';
import { Animated, type StyleProp, type TextStyle } from 'react-native';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { formatSigned, moved, signColor, theme, withAlpha } from '../lib/theme';

/**
 * A live profit-or-loss figure: green while up, red while down, and a short
 * wash of the direction it just moved each time the server sends a new one.
 *
 * The figure is always the one given — nothing is counted up through numbers
 * the account never showed. The wash is the only motion, and it is off for
 * anyone who has asked their phone for less motion; the colour still says it.
 * `null` is an em dash: a missing price is not a zero.
 */
export function PnlText({
  value,
  style,
  tones,
}: {
  value: string | null;
  style?: StyleProp<TextStyle>;
  /** Colours for a figure on a coloured card (the hero), in place of the theme's. */
  tones?: { up: string; down: string; flat: string };
}): React.ReactElement {
  const previous = useRef(value);
  const wash = useRef(new Animated.Value(0)).current;
  const [tone, setTone] = useState<'up' | 'down'>('up');
  const still = useReducedMotion();

  useEffect(() => {
    const direction = moved(previous.current, value);
    previous.current = value;
    if (direction === null || still) return;
    setTone(direction);
    wash.setValue(1);
    Animated.timing(wash, { toValue: 0, duration: 700, useNativeDriver: false }).start();
  }, [value, still, wash]);

  const backgroundColor = wash.interpolate({
    inputRange: [0, 1],
    outputRange: [
      'rgba(0,0,0,0)',
      withAlpha(
        tone === 'up' ? (tones?.up ?? theme.colors.profit) : (tones?.down ?? theme.colors.negative),
        0.16,
      ),
    ],
  });

  return (
    <Animated.Text
      style={[
        style,
        {
          color:
            tones === undefined
              ? value === null
                ? theme.colors.textMuted
                : signColor(value)
              : value === null || !/[1-9]/.test(value)
                ? tones.flat
                : value.startsWith('-')
                  ? tones.down
                  : tones.up,
          writingDirection: NUMERIC_DIRECTION,
          backgroundColor,
          borderRadius: theme.radius.xs,
          paddingHorizontal: 4,
        },
      ]}
    >
      {value === null ? '—' : formatSigned(groupDigits(value))}
    </Animated.Text>
  );
}
