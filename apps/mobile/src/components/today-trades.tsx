import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Empty, ErrorNote, InstrumentBadge, SideTag, SkeletonRows } from './ui';
import { useDockSpace } from './dock';
import { useAccounts } from '../lib/accounts';
import { clockTime, groupDigits } from '../lib/format';
import { groupByDay, heldFor } from '../lib/history-view';
import { useT } from '../lib/i18n';
import { useLiveBook } from '../lib/live';
import { showPrice, usePrecisions } from '../lib/precisions';
import { fixPrice } from '../lib/price';
import { useSession } from '../lib/session';
import { listRow } from '../lib/surfaces';
import { formatSigned, signColor, theme, themedStyles } from '../lib/theme';

interface Trade {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  entryPrice: string;
  exitPrice: string;
  netPnl: string;
  entryTime: string;
  exitTime: string;
}

/**
 * The trades closed today, on the Trade tab beside what is still open: what
 * the session has realised so far, without leaving for History. The same
 * `/trades` the History tab reads, grouped by the same `groupByDay`, so the
 * two never disagree about today's figure.
 */
export function TodayTrades(): React.ReactElement {
  const t = useT();
  const router = useRouter();
  const { api } = useSession();
  const { selected: account } = useAccounts();
  const { versions } = useLiveBook();
  const precisions = usePrecisions();
  const dockSpace = useDockSpace();
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (account === null) {
      setTrades([]);
      return;
    }
    try {
      setTrades(
        await api.get<Trade[]>('/trades', { query: { accountId: account.id, limit: 100 } }),
      );
      setError(null);
    } catch {
      setError(t('history.loadFailed'));
    }
  }, [api, account, t]);

  useEffect(() => {
    void load();
  }, [load, versions.trades]);

  const today = groupByDay(trades ?? []).find((day) => day.when === 'today');
  const rows = today?.trades ?? [];

  return (
    <View style={styles.screen}>
      {error === null ? null : (
        <View style={{ paddingHorizontal: theme.spacing(2) }}>
          <ErrorNote message={error} />
        </View>
      )}
      {today === undefined ? null : (
        <View style={styles.bar}>
          <Text style={styles.barText}>{t('today.count', { n: rows.length })}</Text>
          <Text style={[styles.barNet, { color: signColor(today.net) }]}>
            {formatSigned(groupDigits(fixPrice(today.net, 2)))}
          </Text>
        </View>
      )}
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingBottom: dockSpace }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
        ListEmptyComponent={
          trades === null ? (
            <SkeletonRows rows={4} label={t('common.loading')} />
          ) : (
            <Empty
              art="history"
              message={t('today.none')}
              hint={t('today.noneHint')}
              action={{
                label: t('today.toHistory'),
                onPress: () => router.push('/(tabs)/history'),
              }}
            />
          )
        }
        ListFooterComponent={
          rows.length === 0 ? null : (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/history')}
              style={styles.more}
            >
              <Text style={styles.moreText}>{t('today.toHistory')}</Text>
            </Pressable>
          )
        }
        renderItem={({ item }) => (
          <View style={styles.row}>
            <InstrumentBadge code={item.symbol} size={38} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.top}>
                <Text style={styles.symbol}>{item.symbol}</Text>
                <SideTag
                  side={item.side}
                  label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                />
              </View>
              <Text style={styles.detail} numberOfLines={1}>
                {showPrice(item.entryPrice, precisions[item.symbol])}
                <Text style={{ color: theme.colors.textFaint }}> → </Text>
                {showPrice(item.exitPrice, precisions[item.symbol])}
              </Text>
            </View>
            <View>
              <Text style={[styles.net, { color: signColor(item.netPnl) }]}>
                {formatSigned(groupDigits(fixPrice(item.netPnl, 2)))}
              </Text>
              <Text style={styles.when}>
                {clockTime(item.exitTime)}
                {'  '}
                {heldFor(item.entryTime, item.exitTime)}
              </Text>
            </View>
          </View>
        )}
      />
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1 },
  bar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing(2),
    paddingVertical: theme.spacing(1),
  },
  barText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  barNet: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  row: {
    ...listRow(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.5),
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  symbol: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
    letterSpacing: -0.2,
  },
  when: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: 2,
    textAlign: 'right',
  },
  detail: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
    marginTop: 3,
  },
  net: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title, textAlign: 'right' },
  more: { alignSelf: 'center', paddingVertical: theme.spacing(1.5) },
  moreText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.accent,
    fontSize: theme.type.small + 1,
  },
}));
