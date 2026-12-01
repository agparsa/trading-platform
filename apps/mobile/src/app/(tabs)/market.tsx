import type { MarketStatusDto } from '@tp/shared-types';
import { marketLabel } from '../../lib/market-state';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSession } from '../../lib/session';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';
import { Chip, Empty, ErrorNote, InstrumentBadge, Screen } from '../../components/ui';
import { instrumentMark, type InstrumentFamily } from '../../lib/instrument-mark';
import { useDayBars } from '../../components/sparkline';
import { higherOf, lowerOf, pointsBetween, splitPips, spreadPoints } from '../../lib/price';
import { showPrice } from '../../lib/precisions';
import { Icon } from '../../components/icons';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { changePercent } from '../../lib/spark';
import { moved, theme, themedStyles } from '../../lib/theme';
import { useT } from '../../lib/i18n';
import { useOneTap } from '../../lib/one-tap';

interface Quote {
  symbol: string;
  bid: string;
  ask: string;
  /** Served by the API so no client recomputes it. */
  spread: string;
  timestamp: number;
}

/** `/symbols` returns the contract spec plus whether its session is open. */
interface Instrument {
  code: string;
  description: string;
  quoteCurrency: string;
  /** Decimals the instrument is quoted to; every price is spelled with them. */
  pricePrecision?: number;
  enabled: boolean;
  sessionOpen: boolean;
  /** Why the market is shut, and when it is not (§36). Absent on an older API. */
  market?: MarketStatusDto;
}

export default function Market(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState<InstrumentFamily | 'all'>('all');
  const [view, setView] = useState<'list' | 'table'>('list');
  const router = useRouter();
  const [instruments, setInstruments] = useState<Instrument[] | null>(null);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  /**
   * Prices arrive on the socket, not from a poll loop.
   *
   * A refetch every two seconds is a fixed cost per client per second whether
   * or not anything moved, and it is late by up to the interval on the one tick
   * that mattered. The REST call below runs once, to fill the list before the
   * first frame arrives.
   */
  const { quotes: live, status } = useRealtimeQuotes();
  const oneTap = useOneTap();
  const dayBars = useDayBars(
    (instruments ?? []).filter((row) => row.enabled).map((row) => row.code),
  );
  /** One-tap armed: the order goes now. Otherwise the ticket, to review it. */
  const press = (code: string, side: 'BUY' | 'SELL') => {
    if (oneTap.armed) void oneTap.send(code, side);
    else router.push(`/trade/${code}?side=${side}`);
  };

  const loadQuotes = useCallback(async () => {
    try {
      const next = await api.get<Quote[]>('/market/quotes');
      setQuotes(Object.fromEntries(next.map((quote) => [quote.symbol, quote])));
      setError(null);
    } catch {
      setError(t('quotes.loadFailed'));
    }
  }, [api, t]);

  useEffect(() => {
    void (async () => {
      try {
        setInstruments(await api.get<Instrument[]>('/symbols'));
      } catch {
        setError(t('quotes.instrumentsFailed'));
      }
      await loadQuotes();
    })();
  }, [api, loadQuotes, t]);

  useEffect(() => {
    setQuotes((current) => ({ ...current, ...live }));
    // `live` is the only trigger that matters; including `quotes` would loop.
  }, [live]);

  const needle = search.trim().toUpperCase();
  const rows = (instruments ?? []).filter(
    (instrument) =>
      instrument.enabled &&
      (family === 'all' || instrumentMark(instrument.code).family === family) &&
      (needle === '' ||
        instrument.code.includes(needle) ||
        instrument.description.toUpperCase().includes(needle)),
  );

  return (
    <Screen>
      {error === null ? null : <ErrorNote message={error} />}
      {status === 'live' ? null : (
        <Text style={styles.status}>
          {status === 'reconnecting' ? t('quotes.reconnecting') : t('quotes.connecting')}
        </Text>
      )}
      <View style={styles.searchRow}>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t('quotes.search')}
          placeholderTextColor={theme.colors.textFaint}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.search}
          accessibilityLabel={t('quotes.search')}
        />
        {/* MetaTrader's list, or TradeLocker's table: the trader's pick. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view === 'list' ? t('quotes.viewTable') : t('quotes.viewList')}
          onPress={() => setView(view === 'list' ? 'table' : 'list')}
          style={({ pressed }) => [styles.viewToggle, pressed ? { opacity: 0.7 } : null]}
        >
          <Icon
            name={view === 'list' ? 'quotes' : 'account'}
            color={theme.colors.textMuted}
            size={20}
          />
        </Pressable>
      </View>
      <View style={styles.families}>
        {FAMILIES.filter(
          (value) =>
            value === 'all' ||
            (instruments ?? []).some(
              (row) => row.enabled && instrumentMark(row.code).family === value,
            ),
        ).map((value) => (
          <Chip
            key={value}
            label={t(`quotes.family.${value}`)}
            active={family === value}
            onPress={() => setFamily(value)}
          />
        ))}
      </View>
      <FlatList
        data={rows}
        keyExtractor={(item) => item.code}
        style={styles.list}
        contentContainerStyle={{ paddingBottom: theme.spacing(2) }}
        extraData={view}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.colors.textMuted}
            onRefresh={() => {
              setRefreshing(true);
              void loadQuotes().finally(() => setRefreshing(false));
            }}
          />
        }
        ListEmptyComponent={
          <Empty message={instruments === null ? t('common.loading') : t('quotes.none')} />
        }
        ListHeaderComponent={
          view === 'table' ? (
            <View style={[styles.tableRow, styles.tableHead]}>
              <Text style={[styles.th, { flex: 1.4 }]}>{t('quotes.instrument')}</Text>
              <Text style={[styles.th, styles.num, { flex: 1 }]}>{t('quotes.bid')}</Text>
              <Text style={[styles.th, styles.num, { flex: 1 }]}>{t('quotes.ask')}</Text>
              <Text style={[styles.th, styles.spreadCol]}>{t('quotes.spreadShort')}</Text>
            </View>
          ) : null
        }
        renderItem={({ item }) => {
          const quote = quotes[item.code];
          const day = dayBars[item.code];
          const precision = item.pricePrecision;
          const pct = changePercent(day?.first ?? null, quote?.bid ?? null);
          const pts =
            day === undefined || quote === undefined
              ? null
              : pointsBetween(day.first, quote.bid, precision);
          const up = pct === null || !pct.startsWith('-');
          const spread =
            quote === undefined ? null : (spreadPoints(quote.spread, precision) ?? quote.spread);
          const low = lowerOf(day?.low, quote?.bid);
          const high = higherOf(day?.high, quote?.bid);
          const openChart = () => router.push(`/(tabs)/chart?symbol=${item.code}`);

          if (view === 'table') {
            return (
              // Not one button: the instrument opens the chart, each price
              // trades. A press must mean exactly one thing.
              <View style={styles.tableRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('quotes.chart')} ${item.code}`}
                  onPress={openChart}
                  style={({ pressed }) => [
                    styles.tableInstrument,
                    { flex: 1.4 },
                    pressed ? { opacity: 0.6 } : null,
                  ]}
                >
                  <InstrumentBadge code={item.code} size={20} />
                  <Text style={styles.tableCode} numberOfLines={1}>
                    {item.code}
                  </Text>
                </Pressable>
                <TickPrice
                  price={quote?.bid ?? null}
                  precision={precision}
                  style={[styles.tablePrice, styles.num]}
                  palette="market"
                  label={`${t('common.sell')} ${item.code}`}
                  onPress={() => press(item.code, 'SELL')}
                />
                <TickPrice
                  price={quote?.ask ?? null}
                  precision={precision}
                  style={[styles.tablePrice, styles.num]}
                  palette="market"
                  label={`${t('common.buy')} ${item.code}`}
                  onPress={() => press(item.code, 'BUY')}
                />
                <Text style={[styles.tableSpread, styles.spreadCol]}>{spread ?? '—'}</Text>
              </View>
            );
          }

          return (
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t('quotes.chart')} ${item.code}`}
                onPress={openChart}
                style={({ pressed }) => [styles.left, pressed ? { opacity: 0.6 } : null]}
              >
                <InstrumentBadge code={item.code} size={36} />
                <View style={styles.instrument}>
                  {item.sessionOpen ? (
                    <Text
                      style={[
                        styles.change,
                        { color: up ? theme.colors.profit : theme.colors.negative },
                      ]}
                      numberOfLines={1}
                    >
                      {pct ?? '—'} {pts ?? ''}
                    </Text>
                  ) : (
                    <Text
                      style={[styles.change, { color: theme.colors.warning }]}
                      numberOfLines={1}
                    >
                      {item.market === undefined ? t('market.closed') : marketLabel(item.market, t)}
                    </Text>
                  )}
                  <Text style={styles.code} numberOfLines={1}>
                    {item.code}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {quote === undefined
                      ? ''
                      : new Date(quote.timestamp).toLocaleTimeString(undefined, { hour12: false })}
                    {spread === null ? '' : `  ⇆ ${spread}`}
                  </Text>
                </View>
              </Pressable>
              <View style={styles.right}>
                <View style={styles.prices}>
                  <TickPrice
                    price={quote?.bid ?? null}
                    precision={precision}
                    big
                    armed={oneTap.armed}
                    busy={oneTap.busy === `${item.code}:SELL`}
                    label={`${t('common.sell')} ${item.code} ${quote?.bid ?? ''}`}
                    onPress={() => press(item.code, 'SELL')}
                  />
                  <TickPrice
                    price={quote?.ask ?? null}
                    precision={precision}
                    big
                    armed={oneTap.armed}
                    busy={oneTap.busy === `${item.code}:BUY`}
                    label={`${t('common.buy')} ${item.code} ${quote?.ask ?? ''}`}
                    onPress={() => press(item.code, 'BUY')}
                  />
                </View>
                <Text style={styles.range} numberOfLines={1}>
                  L: {low === null ? '—' : showPrice(low, precision)}
                  {'   '}H: {high === null ? '—' : showPrice(high, precision)}
                </Text>
              </View>
            </View>
          );
        }}
      />
    </Screen>
  );
}

/**
 * One price that can be pressed: SELL at the bid, BUY at the ask. Coloured by
 * its last move — blue up, red down, as MetaTrader colours a quote — or green
 * and red in the table, as TradeLocker does. The pips are drawn large.
 */
function TickPrice({
  price,
  precision,
  big = false,
  palette = 'mt',
  style,
  label,
  onPress,
  armed = false,
  busy = false,
}: {
  price: string | null;
  precision: number | undefined;
  big?: boolean;
  palette?: 'mt' | 'market';
  style?: StyleProp<TextStyle>;
  label: string;
  onPress: () => void;
  armed?: boolean;
  busy?: boolean;
}): React.ReactElement {
  const previous = useRef(price);
  const [direction, setDirection] = useState<'up' | 'down' | null>(null);
  useEffect(() => {
    const move = moved(previous.current, price);
    previous.current = price;
    if (move !== null) setDirection(move);
  }, [price]);
  const color =
    direction === null
      ? theme.colors.text
      : direction === 'up'
        ? palette === 'mt'
          ? theme.colors.profit
          : theme.colors.positive
        : theme.colors.negative;
  if (price === null) {
    return <Text style={[styles.priceEmpty, style, big ? null : { flex: 1 }]}>—</Text>;
  }
  const parts = splitPips(price, precision);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        // A table cell shares the row's width with its column.
        big ? styles.bigPrice : { flex: 1 },
        armed && big ? styles.armedPrice : null,
        pressed ? { opacity: 0.6 } : null,
        busy ? { opacity: 0.5 } : null,
      ]}
    >
      {big ? (
        <Text style={{ color, writingDirection: NUMERIC_DIRECTION }} numberOfLines={1}>
          <Text style={styles.bigHead}>{parts.head}</Text>
          <Text style={styles.bigPips}>{parts.pips}</Text>
          <Text style={styles.bigTail}>{parts.tail}</Text>
        </Text>
      ) : (
        <Text style={[style, { color, writingDirection: NUMERIC_DIRECTION }]} numberOfLines={1}>
          {showPrice(price, precision)}
        </Text>
      )}
    </Pressable>
  );
}

const FAMILIES: ReadonlyArray<InstrumentFamily | 'all'> = ['all', 'fx', 'metal', 'crypto', 'other'];

const styles = themedStyles(() => ({
  search: {
    flex: 1,
    fontFamily: theme.font.regular,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    color: theme.colors.text,
    minHeight: theme.control.md,
    paddingHorizontal: theme.spacing(1.75),
    fontSize: theme.type.body,
  },
  families: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing(0.75),
    marginBottom: theme.spacing(1.5),
  },
  searchRow: { flexDirection: 'row', gap: theme.spacing(1), marginBottom: theme.spacing(1.25) },
  viewToggle: {
    width: theme.control.md,
    minHeight: theme.control.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1),
    paddingHorizontal: 2,
    paddingVertical: theme.spacing(1.25),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  pressed: { backgroundColor: theme.colors.surfaceRaised },
  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    minWidth: 0,
  },
  instrument: { flex: 1, alignItems: 'flex-start', minWidth: 0 },
  change: { fontFamily: theme.font.mono, fontSize: theme.type.label },
  code: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.title,
    marginTop: 1,
  },
  meta: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: 2,
  },
  right: { alignItems: 'flex-end' },
  prices: { flexDirection: 'row', gap: theme.spacing(1.25), alignItems: 'flex-end' },
  bigPrice: { borderRadius: theme.radius.xs, paddingHorizontal: 2 },
  armedPrice: { borderBottomWidth: 2, borderBottomColor: theme.colors.warning },
  bigHead: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  bigPips: { fontFamily: theme.font.monoHeavy, fontSize: 24 },
  bigTail: { fontFamily: theme.font.monoBold, fontSize: theme.type.label },
  priceEmpty: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.title,
  },
  range: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: 4,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
    minHeight: 44,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  tableHead: { minHeight: 34 },
  th: { fontFamily: theme.font.medium, color: theme.colors.textMuted, fontSize: theme.type.small },
  num: { textAlign: 'right', paddingLeft: theme.spacing(1) },
  spreadCol: { width: 44, textAlign: 'right' },
  tableInstrument: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  tableCode: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.small },
  tablePrice: { fontFamily: theme.font.mono, fontSize: theme.type.small },
  tableSpread: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  status: {
    fontFamily: theme.font.regular,
    color: theme.colors.warning,
    fontSize: theme.type.label,
    marginBottom: theme.spacing(1),
    textAlign: 'center',
  },
}));
