import React, { useRef } from 'react';
import { Animated, Platform, Pressable } from 'react-native';
import { Icon } from './icons';
import { useT } from '../lib/i18n';
import { theme } from '../lib/theme';
import { favourites, useFavourites } from '../lib/use-favourites';
import { useReducedMotion } from '../lib/use-reduced-motion';

const NATIVE = Platform.OS !== 'web';

/** Marks an instrument as a favourite; full and gold while it is one. */
export function StarButton({
  code,
  ink = false,
}: {
  code: string;
  /** On a stage. */
  ink?: boolean;
}): React.ReactElement {
  const t = useT();
  const on = useFavourites().includes(code);
  const still = useReducedMotion();
  const size = useRef(new Animated.Value(1)).current;
  const press = () => {
    favourites.toggle(code);
    if (still || on) return;
    size.setValue(0.6);
    Animated.spring(size, {
      toValue: 1,
      friction: 4,
      tension: 160,
      useNativeDriver: NATIVE,
    }).start();
  };
  const idle = ink ? theme.colors.inkMuted : theme.colors.textFaint;
  const lit = ink ? theme.colors.inkWarn : theme.colors.star;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={t(on ? 'quotes.unfavourite' : 'quotes.favourite', { symbol: code })}
      hitSlop={10}
      onPress={press}
      style={{
        width: theme.control.sm,
        height: theme.control.sm,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Animated.View style={{ transform: [{ scale: size }] }}>
        <Icon name={on ? 'starFull' : 'star'} color={on ? lit : idle} size={22} />
      </Animated.View>
    </Pressable>
  );
}
