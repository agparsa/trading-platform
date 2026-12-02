import React, { useCallback, useEffect, useState } from 'react';
import { groupDigits } from '../../lib/format';
import { StyleSheet, Text, View } from 'react-native';
import { AccountPicker } from '../../components/account-picker';
import { Segmented } from '../../components/ui';
import { PnlText } from '../../components/pnl-text';
import { useAccounts } from '../../lib/accounts';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import { applyAccount } from '../../lib/live-book';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';
import Orders from './orders';
import Positions from './positions';

interface AccountState {
  accountId: string;
  currency: string;
  balance: string;
  equity: string;
  usedMargin: string;
  freeMargin: string;
  marginLevel: string | null;
  floatingPnl: string;
  updatedAt: number;
}

/**
 * What is open on the selected account, under the account's own figures —
 * the screen a trader keeps coming back to.
 *
 * The figures are the server's: the REST snapshot when the screen opens, then
 * each valuation the socket sends laid over it. Positions and orders are the
 * same screens they were as tabs, side by side behind one switch.
 */
export default function Trade(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { selected } = useAccounts();
  const live = useLiveBook();
  const [snapshot, setSnapshot] = useState<AccountState | undefined>(undefined);
  const [view, setView] = useState<'positions' | 'orders'>('positions');

  const load = useCallback(async () => {
    if (selected === null) return;
    try {
      setSnapshot(await api.get<AccountState>(`/accounts/${selected.id}/state`));
    } catch {
      // The strip keeps what it had; the lists below say their own failures.
    }
  }, [api, selected]);

  useEffect(() => {
    void load();
  }, [load, live.versions.account]);

  const state = applyAccount(
    snapshot?.accountId === selected?.id ? snapshot : undefined,
    selected === null ? undefined : live.accounts[selected.id],
  );

  return (
    <View style={styles.screen}>
      <AccountPicker />
      {/* The account in one card, as a terminal heads its trade panel: what
          it is worth and what is floating, then the four figures that say
          how much room is left. Two by two, so no figure is cut short. */}
      <View style={styles.card}>
        <View style={styles.top}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{t('account.equity')}</Text>
            <Text
              style={[styles.equity, { writingDirection: NUMERIC_DIRECTION }]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {state === undefined ? '—' : groupDigits(state.equity)}
              <Text style={styles.currency}> {selected?.currency ?? ''}</Text>
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.label}>{t('account.floating')}</Text>
            <PnlText value={state?.floatingPnl ?? null} style={styles.floating} />
          </View>
        </View>
        <View style={styles.grid}>
          <Cell label={t('account.balance')} value={state?.balance ?? selected?.balance} />
          <Cell label={t('account.margin')} value={state?.usedMargin} />
          <Cell label={t('account.freeMargin')} value={state?.freeMargin} />
          <Cell
            label={t('account.marginLevel')}
            value={
              state === undefined
                ? undefined
                : state.marginLevel === null
                  ? '—'
                  : `${state.marginLevel}%`
            }
          />
        </View>
      </View>
      <View style={styles.switch}>
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'positions', label: t('screen.positions') },
            { value: 'orders', label: t('screen.orders') },
          ]}
        />
      </View>
      <View style={{ flex: 1 }}>{view === 'positions' ? <Positions /> : <Orders />}</View>
    </View>
  );
}

function Cell({ label, value }: { label: string; value: string | undefined }): React.ReactElement {
  return (
    <View style={styles.cell}>
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[styles.value, { writingDirection: NUMERIC_DIRECTION }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value === undefined ? '—' : groupDigits(value)}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    marginHorizontal: theme.spacing(2),
    marginTop: theme.spacing(1.5),
    paddingHorizontal: theme.spacing(1.75),
    paddingTop: theme.spacing(1.5),
    paddingBottom: theme.spacing(0.75),
  },
  top: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.spacing(1.5) },
  equity: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.text,
    fontSize: 24,
    marginTop: 2,
  },
  currency: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  floating: {
    fontFamily: theme.font.monoBold,
    fontSize: theme.type.title,
    marginTop: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: theme.spacing(1.25),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing(0.5),
  },
  cell: { width: '50%', paddingVertical: theme.spacing(0.75), paddingRight: theme.spacing(1) },
  label: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
  },
  value: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.small + 1,
    marginTop: 3,
  },
  switch: { marginHorizontal: theme.spacing(2), marginTop: theme.spacing(1.5) },
}));
