import React, { useCallback, useEffect, useState } from 'react';
import { groupDigits } from '../../lib/format';
import { StyleSheet, Text, View } from 'react-native';
import { AccountPicker } from '../../components/account-picker';
import { Segmented } from '../../components/ui';
import { PnlText } from '../../components/pnl-text';
import { HERO_INK, HeroCard } from '../../components/hero-card';
import { useAccounts } from '../../lib/accounts';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import { applyAccount } from '../../lib/live-book';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';
import { TodayTrades } from '../../components/today-trades';
import { marginGauge } from '../../lib/margin-gauge';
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
  const [view, setView] = useState<'positions' | 'orders' | 'today'>('positions');
  /** The account's own margin-call and stop-out levels, for the bar. */
  const [levels, setLevels] = useState<{ call: string; stopOut: string } | null>(null);

  useEffect(() => {
    if (selected === null) return;
    let cancelled = false;
    void api
      .get<{ marginCallLevelPercent: string; stopOutLevelPercent: string }>(
        `/accounts/${selected.id}/settings`,
      )
      .then((row) => {
        if (!cancelled)
          setLevels({ call: row.marginCallLevelPercent, stopOut: row.stopOutLevelPercent });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, selected]);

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

  const gauge =
    levels === null ? null : marginGauge(state?.marginLevel ?? null, levels.call, levels.stopOut);

  return (
    <View style={styles.screen}>
      <AccountPicker />
      {/* The account as an instrument readout, always in full: what it is
          worth, what is floating and what is free on top; balance, margin and
          margin level under them, with the level on a bar that marks the
          account's own margin-call and stop-out points. */}
      <HeroCard style={styles.card} accessibilityLabel={t('trade.accountFigures')}>
        <View style={styles.readout}>
          <Readout label={t('account.equity')} value={state?.equity} strong />
          <View style={styles.readoutRule} />
          <View style={styles.readoutCell}>
            <Text style={styles.label}>{t('account.floating')}</Text>
            <PnlText
              value={state?.floatingPnl ?? null}
              style={styles.floating}
              tones={{ up: HERO_INK.up, down: HERO_INK.down, flat: HERO_INK.text }}
            />
          </View>
          <View style={styles.readoutRule} />
          <Readout label={t('account.freeMargin')} value={state?.freeMargin} strong />
        </View>
        <View style={styles.readoutLower}>
          <Readout label={t('account.balance')} value={state?.balance ?? selected?.balance} />
          <View style={styles.readoutRule} />
          <Readout label={t('account.margin')} value={state?.usedMargin} />
          <View style={styles.readoutRule} />
          <Readout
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
        {gauge === null ? null : (
          <View style={styles.track} accessibilityElementsHidden>
            <View
              style={[
                styles.fill,
                {
                  width: `${gauge.fill * 100}%`,
                  backgroundColor:
                    gauge.zone === 'stopOut'
                      ? HERO_INK.down
                      : gauge.zone === 'call'
                        ? HERO_INK.warn
                        : HERO_INK.up,
                },
              ]}
            />
            <View
              style={[
                styles.mark,
                { left: `${gauge.stopOutAt * 100}%`, backgroundColor: HERO_INK.down },
              ]}
            />
            <View
              style={[
                styles.mark,
                { left: `${gauge.callAt * 100}%`, backgroundColor: HERO_INK.warn },
              ]}
            />
          </View>
        )}
      </HeroCard>
      <View style={styles.switch}>
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'positions', label: t('screen.positions') },
            { value: 'orders', label: t('screen.orders') },
            { value: 'today', label: t('trade.today') },
          ]}
        />
      </View>
      <View style={{ flex: 1 }}>
        {view === 'positions' ? <Positions /> : view === 'orders' ? <Orders /> : <TodayTrades />}
      </View>
    </View>
  );
}

function Readout({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string | undefined;
  strong?: boolean;
}): React.ReactElement {
  return (
    <View style={styles.readoutCell}>
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[strong ? styles.equity : styles.value, { writingDirection: NUMERIC_DIRECTION }]}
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
  card: { marginHorizontal: theme.spacing(2), marginTop: theme.spacing(1.5), marginBottom: 0 },
  readout: { flexDirection: 'row', alignItems: 'center' },
  readoutLower: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: theme.spacing(1),
    paddingTop: theme.spacing(1),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: HERO_INK.rule,
  },
  track: {
    height: 5,
    borderRadius: 3,
    marginTop: theme.spacing(1.25),
    backgroundColor: HERO_INK.wash,
    overflow: 'hidden',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 2 },
  mark: { position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1 },
  readoutCell: { flex: 1, minWidth: 0 },
  readoutRule: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: HERO_INK.rule,
    marginHorizontal: theme.spacing(1.25),
  },
  equity: {
    fontFamily: theme.font.monoHeavy,
    color: HERO_INK.text,
    fontSize: theme.type.title + 1,
    marginTop: 2,
  },
  floating: {
    fontFamily: theme.font.monoHeavy,
    fontSize: theme.type.title + 1,
    marginTop: 2,
    marginLeft: -4,
    alignSelf: 'flex-start',
  },
  label: {
    fontFamily: theme.font.medium,
    color: HERO_INK.muted,
    fontSize: theme.type.caption,
  },
  value: {
    fontFamily: theme.font.monoBold,
    color: HERO_INK.text,
    fontSize: theme.type.small + 1,
    marginTop: 3,
  },
  switch: { marginHorizontal: theme.spacing(2), marginTop: theme.spacing(1.5) },
}));
