import React from 'react';
import { Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon } from './icons';
import { useT } from '../lib/i18n';
import { stepLots } from '../lib/level-points';
import { theme, themedStyles } from '../lib/theme';
import { typedNumber } from '../lib/typed-number';

/**
 * How many lots: typed, or stepped along the instrument's own grid. The same
 * control on the ticket and under the chart; the server checks the volume
 * either way.
 */
export function LotStepper({
  value,
  onChange,
  grid,
  label,
  size = 'md',
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  grid: { step: string; min: string } | null;
  /** What the field is called, read aloud. */
  label: string;
  /** `md` for the ticket, `sm` for the bar under the chart, which names its unit inside. */
  size?: 'md' | 'sm';
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const t = useT();
  const small = size === 'sm';
  const button = (by: 1 | -1) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={by === 1 ? t('ticket.increase') : t('ticket.decrease')}
      onPress={() => onChange(stepLots(value, grid, by))}
      hitSlop={4}
      style={({ pressed }) => [
        styles.button,
        small ? styles.buttonSm : null,
        pressed ? { transform: [{ scale: 0.92 }], opacity: 0.8 } : null,
      ]}
    >
      <Icon name={by === 1 ? 'plus' : 'minus'} color={theme.colors.text} size={small ? 16 : 20} />
    </Pressable>
  );
  return (
    <View style={[styles.box, small ? styles.boxSm : null, style ?? null]}>
      {button(-1)}
      <View style={styles.middle}>
        <TextInput
          style={[styles.input, small ? styles.inputSm : null]}
          value={value}
          onChangeText={(text) => onChange(typedNumber(text))}
          keyboardType="decimal-pad"
          accessibilityLabel={label}
          selectionColor={theme.colors.accent}
        />
        {small ? <Text style={styles.unit}>{t('oneTap.lots')}</Text> : null}
      </View>
      {button(1)}
    </View>
  );
}

const styles = themedStyles(() => ({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 6,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.surfaceRaised,
  },
  boxSm: { padding: 4, borderRadius: theme.radius.md },
  button: {
    width: theme.control.lg,
    height: theme.control.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSm: {
    width: theme.control.sm,
    height: theme.control.sm,
    borderRadius: theme.radius.sm,
  },
  middle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 4,
  },
  input: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.text,
    fontSize: theme.type.display,
    textAlign: 'center',
    minWidth: 90,
    padding: 0,
  },
  inputSm: { fontSize: theme.type.title, minWidth: 44, width: 48 },
  unit: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
}));
