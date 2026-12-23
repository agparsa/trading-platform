import React from 'react';
import { Pressable, Text } from 'react-native';
import { Icon, type IconName } from './icons';
import { theme, themedStyles } from '../lib/theme';

/**
 * One of a few things to do with what is on the screen, side by side: its icon
 * over its word. On the ink of a stage, or on a sheet. For ways to go and things
 * to start; what sends an order is a button with the side's colour, never this.
 */
export function ActionTile({
  icon,
  label,
  onPress,
  disabled = false,
  ink = false,
  accessibilityLabel,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  ink?: boolean;
  accessibilityLabel?: string;
}): React.ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        ink ? styles.tileInk : null,
        disabled ? { opacity: 0.45 } : null,
        pressed ? { opacity: 0.7 } : null,
      ]}
    >
      <Icon name={icon} color={ink ? theme.colors.inkAccent : theme.colors.accent} size={20} />
      <Text style={[styles.label, ink ? styles.labelInk : null]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  tile: {
    flex: 1,
    minHeight: 60,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceRaised,
  },
  tileInk: { backgroundColor: theme.colors.inkRaised },
  label: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.small,
  },
  labelInk: { color: theme.colors.inkText },
}));
