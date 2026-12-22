import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useAccounts } from '../lib/accounts';
import { useT } from '../lib/i18n';
import { theme, themedStyles, withAlpha } from '../lib/theme';

/**
 * DEMO or LIVE, in the same two colours everywhere it appears.
 *
 * Which kind of money an order risks is the one fact a trader must never have
 * to work out. Amber for demo (virtual funds), green for live (real money); the
 * word is always written, so the colour is never the only signal.
 */
export function AccountTypeBadge({
  type,
  small = false,
  onInk = false,
}: {
  type: string;
  small?: boolean;
  /** On a stage, where the page's amber and green would be too dark to read. */
  onInk?: boolean;
}): React.ReactElement {
  const t = useT();
  const live = type === 'LIVE';
  const ink = onInk
    ? live
      ? theme.colors.inkUp
      : theme.colors.inkWarn
    : live
      ? theme.colors.positive
      : theme.colors.warning;
  return (
    <View
      style={[
        styles.badge,
        small ? styles.small : null,
        { backgroundColor: withAlpha(ink, onInk ? 0.16 : 0.1) },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: ink }]} />
      <Text style={[styles.text, small ? styles.smallText : null, { color: ink }]}>
        {t(live ? 'account.type.LIVE' : 'account.type.DEMO')}
      </Text>
    </View>
  );
}

/**
 * The selected account in a screen's header: its kind and its number. Pressed,
 * it opens the account. Shown on every tab and on the ticket, so the answer to
 * "is this real money" is always in the corner of the screen.
 */
export function AccountHeaderChip(): React.ReactElement | null {
  const t = useT();
  const router = useRouter();
  const { selected } = useAccounts();
  if (selected === null) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('account.headerChip', {
        type: t(selected.type === 'LIVE' ? 'account.type.LIVE' : 'account.type.DEMO'),
        number: selected.number,
      })}
      onPress={() => router.push('/(tabs)')}
      hitSlop={8}
      style={({ pressed }) => [styles.chip, pressed ? { opacity: 0.6 } : null]}
    >
      <AccountTypeBadge type={selected.type} small onInk />
      <Text style={styles.number} numberOfLines={1}>
        {selected.number}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: theme.radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  small: { paddingHorizontal: 7, paddingVertical: 3, gap: 4 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: {
    fontFamily: theme.font.bold,
    fontSize: theme.type.label,
  },
  smallText: { fontSize: theme.type.caption },
  // A pill on the stage: the kind, then the number.
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 4,
    paddingRight: 11,
    minHeight: theme.control.xs,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.inkRaised,
  },
  number: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.inkText,
    fontSize: theme.type.small,
  },
}));
