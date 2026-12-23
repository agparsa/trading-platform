import React from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { theme, themedStyles } from '../lib/theme';
import { shouldOfferChoice } from '../lib/account-selection';
import { useAccounts } from '../lib/accounts';
import { useT } from '../lib/i18n';
import { AccountTypeBadge } from './account-type';

/**
 * Which account this screen is acting on, and a way to change it.
 *
 * Shown only when there is more than one — a chooser with one choice is
 * furniture, and the screens are small. When it is shown it is not decoration:
 * every screen below it acts on whatever is selected here, so the selected chip
 * is the answer to "where is this order going".
 *
 * One line, scrolled sideways: wrapped, a second account took a line of its own out
 * of the order ticket.
 */
export function AccountPicker({
  flush = false,
}: {
  /** Inside something that already has the page's margins. */
  flush?: boolean;
}): React.ReactElement | null {
  const t = useT();
  const { accounts, selected, select } = useAccounts();
  if (!shouldOfferChoice(accounts)) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.line}
      contentContainerStyle={[styles.row, flush ? styles.flush : null]}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('more.accounts')}
    >
      {accounts.map((account) => {
        const active = account.id === selected?.id;
        return (
          <Pressable
            key={account.id}
            onPress={() => select(account.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={t('account.picker', {
              number: account.number,
              currency: account.currency,
            })}
            style={({ pressed }) => [
              styles.chip,
              active ? styles.active : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <AccountTypeBadge type={account.type} small />
            <Text style={[styles.label, active ? styles.activeLabel : null]}>
              {account.number} · {account.currency}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = themedStyles(() => ({
  // A scroller takes whatever height it is given; this one is as tall as its chips.
  line: { flexGrow: 0, flexShrink: 0 },
  row: {
    flexDirection: 'row',
    gap: theme.spacing(1),
    paddingHorizontal: theme.spacing(2),
    paddingVertical: theme.spacing(1.5),
  },
  flush: { paddingHorizontal: 0, paddingTop: 0 },
  chip: {
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: 8,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  active: { backgroundColor: theme.colors.surface, borderColor: theme.colors.accent },
  pressed: { opacity: 0.6 },
  label: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  activeLabel: { fontFamily: theme.font.semibold, color: theme.colors.text },
}));
