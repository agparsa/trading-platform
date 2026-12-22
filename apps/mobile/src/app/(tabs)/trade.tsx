import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { AccountPicker } from '../../components/account-picker';
import { Segmented } from '../../components/ui';
import { AccountStage } from '../../components/account-stage';
import { Stage } from '../../components/stage';
import { useAccounts } from '../../lib/accounts';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import { applyAccount } from '../../lib/live-book';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';
import { TodayTrades } from '../../components/today-trades';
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

  return (
    <View style={styles.screen}>
      <Stage title={t('tab.trade')} sheet="surface" arc={false}>
        <AccountStage
          figures={state}
          balance={selected?.balance}
          currency={state?.currency ?? selected?.currency ?? ''}
          levels={levels}
        />
      </Stage>
      <AccountPicker />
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

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: theme.colors.surface },
  switch: { marginHorizontal: theme.spacing(2), marginBottom: theme.spacing(0.5) },
}));
