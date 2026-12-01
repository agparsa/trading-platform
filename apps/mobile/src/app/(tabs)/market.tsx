import { entrySideOf } from '@tp/financial-core';
import type { MarketStatusDto } from '@tp/shared-types';
import { marketLabel } from '../../lib/market-state';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useSession } from '../../lib/session';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';
import { Empty, ErrorNote, InstrumentBadge, Screen } from '../../components/ui';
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

  const [open, setOpen] = useState<string | null>(null);
  /**
   * The first one-tap press asks once before it sends. That question is its
   * own dialog; the sheet steps aside so it is never hidden underneath.
   */
  const asking = oneTap.firstPress !== null;
  useEffect(() => {
    if (asking) setOpen(null);
  }, [asking]);
  const [searching, setSearching] = useState(false);
  const opened = open === null ? undefined : (instruments ?? []).find((row) => row.code === open);

  return (
    <Screen>
      {error === null ? null : <ErrorNote message={error} />}
      {status === 'live' ? null : (
        <Text style={styles.status}>
          {status === 'reconnecting' ? t('quotes.reconnecting') : t('quotes.connecting')}
        </Text>
      )}
      {/* One slim bar: the families as text tabs, search and the view on the
          right. MetaTrader starts its list almost at the top; so does this. */}
      <View style={styles.bar}>
        {searching ? (
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={t('quotes.search')}
            placeholderTextColor={theme.colors.textFaint}
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            style={styles.search}
            accessibilityLabel={t('quotes.search')}
          />
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={styles.tabs}
          >
            {FAMILIES.filter(
              (value) =>
                value === 'all' ||
                (instruments ?? []).some(
                  (row) => row.enabled && instrumentMark(row.code).family === value,
                ),
            ).map((value) => (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityState={{ selected: family === value }}
                onPress={() => setFamily(value)}
                style={styles.tab}
              >
                <Text style={[styles.tabText, family === value ? styles.tabTextOn : null]}>
                  {t(`quotes.family.${value}`)}
                </Text>
                <View style={[styles.tabLine, family === value ? styles.tabLineOn : null]} />
              </Pressable>
            ))}
          </ScrollView>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('quotes.search')}
          onPress={() => {
            if (searching) setSearch('');
            setSearching(!searching);
          }}
          hitSlop={8}
          style={styles.barButton}
        >
          <Text style={styles.barGlyph}>{searching ? '✕' : '⌕'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view === 'list' ? t('quotes.viewTable') : t('quotes.viewList')}
          onPress={() => setView(view === 'list' ? 'table' : 'list')}
          hitSlop={8}
          style={styles.barButton}
        >
          <Icon
            name={view === 'list' ? 'account' : 'quotes'}
            color={theme.colors.textMuted}
            size={20}
          />
        </Pressable>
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
              <Text style={[styles.th, styles.num]}>{t('quotes.bid')}</Text>
              <Text style={[styles.th, styles.num]}>{t('quotes.ask')}</Text>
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
          // The colour follows the points, not the rounded percentage: a
          // move of -1 point reads 0.00% and must not show as a gain.
          const sign = pts ?? pct;
          const tone =
            sign === null || /^[+-]?0(\.0*)?%?$/.test(sign)
              ? theme.colors.textMuted
              : sign.startsWith('-')
                ? theme.colors.negative
                : theme.colors.profit;
          const spread =
            quote === undefined ? null : (spreadPoints(quote.spread, precision) ?? quote.spread);
          const low = lowerOf(day?.low, quote?.bid);
          const high = higherOf(day?.high, quote?.bid);

          // One press, one meaning: the row opens its sheet — trade, chart,
          // details — as MetaTrader's does. A price in a scrolling list is
          // not a button: with one-tap on it would be an order.
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.code} ${quote?.bid ?? ''} ${quote?.ask ?? ''}`}
              onPress={() => setOpen(item.code)}
              style={({ pressed }) => [
                view === 'table' ? styles.tableRow : styles.row,
                pressed ? styles.pressed : null,
              ]}
            >
              {view === 'table' ? (
                <>
                  <View style={[styles.tableInstrument, { flex: 1.4 }]}>
                    <InstrumentBadge code={item.code} size={20} />
                    <Text style={styles.tableCode} numberOfLines={1}>
                      {item.code}
                    </Text>
                  </View>
                  <TickPrice price={quote?.bid ?? null} precision={precision} palette="market" />
                  <TickPrice price={quote?.ask ?? null} precision={precision} palette="market" />
                  <Text style={[styles.tableSpread, styles.spreadCol]}>{spread ?? '—'}</Text>
                </>
              ) : (
                <>
                  <InstrumentBadge code={item.code} size={38} />
                  <View style={styles.instrument}>
                    {item.sessionOpen ? (
                      <Text style={[styles.change, { color: tone }]} numberOfLines={1}>
                        {pct ?? '—'} {pts ?? ''}
                      </Text>
                    ) : (
                      <Text
                        style={[styles.change, { color: theme.colors.warning }]}
                        numberOfLines={1}
                      >
                        {item.market === undefined
                          ? t('market.closed')
                          : marketLabel(item.market, t)}
                      </Text>
                    )}
                    <Text style={styles.code} numberOfLines={1}>
                      {item.code}
                    </Text>
                    <Text style={styles.meta} numberOfLines={1}>
                      {quote === undefined
                        ? ''
                        : new Date(quote.timestamp).toLocaleTimeString(undefined, {
                            hour12: false,
                          })}
                      {spread === null ? '' : `  ⇆ ${spread}`}
                    </Text>
                  </View>
                  <View style={styles.right}>
                    <View style={styles.prices}>
                      <TickPrice price={quote?.bid ?? null} precision={precision} big />
                      <TickPrice price={quote?.ask ?? null} precision={precision} big />
                    </View>
                    <View style={styles.rangeRow}>
                      <Text style={styles.range} numberOfLines={1}>
                        L: {low === null ? '—' : showPrice(low, precision)}
                      </Text>
                      <Text style={styles.range} numberOfLines={1}>
                        H: {high === null ? '—' : showPrice(high, precision)}
                      </Text>
                    </View>
                  </View>
                </>
              )}
            </Pressable>
          );
        }}
      />
      <QuoteSheet
        instrument={opened}
        quote={open === null ? undefined : quotes[open]}
        low={open === null ? null : lowerOf(dayBars[open]?.low, quotes[open]?.bid)}
        high={open === null ? null : higherOf(dayBars[open]?.high, quotes[open]?.bid)}
        armed={oneTap.armed}
        busy={oneTap.busy}
        onClose={() => setOpen(null)}
        onTrade={(side) => {
          if (open === null) return;
          press(open, side);
          if (!oneTap.armed) setOpen(null);
        }}
        onChart={() => {
          if (open === null) return;
          const code = open;
          setOpen(null);
          router.push(`/(tabs)/chart?symbol=${code}`);
        }}
        onTicket={() => {
          if (open === null) return;
          const code = open;
          setOpen(null);
          router.push(`/trade/${code}?side=BUY`);
        }}
      />
    </Screen>
  );
}

const FAMILIES: ReadonlyArray<InstrumentFamily | 'all'> = ['all', 'fx', 'metal', 'crypto', 'other'];

/**
 * A price, coloured by its last move — blue up, red down, as MetaTrader
 * colours a quote; green and red in the table, as TradeLocker does. Large, it
 * is drawn as MetaTrader draws it: the figure, the pips big, the fractional
 * pip small and raised.
 */
function TickPrice({
  price,
  precision,
  big = false,
  palette = 'mt',
}: {
  price: string | null;
  precision: number | undefined;
  big?: boolean;
  palette?: 'mt' | 'market';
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
    return <Text style={[big ? styles.bigEmpty : styles.tablePrice, styles.num]}>—</Text>;
  }
  if (!big) {
    return (
      <Text
        style={[styles.tablePrice, styles.num, { color, writingDirection: NUMERIC_DIRECTION }]}
        numberOfLines={1}
      >
        {showPrice(price, precision)}
      </Text>
    );
  }
  const parts = splitPips(price, precision);
  return (
    <View style={styles.big}>
      <Text style={[styles.bigHead, { color }]}>{parts.head}</Text>
      <Text style={[styles.bigPips, { color }]}>{parts.pips}</Text>
      {parts.tail === '' ? null : <Text style={[styles.bigTail, { color }]}>{parts.tail}</Text>}
    </View>
  );
}

/**
 * The row's sheet, as MetaTrader opens one: the instrument, its live SELL and
 * BUY (sending at once with one-tap, opening the ticket otherwise), the chart,
 * the full ticket, and the facts — spread, the day's range, the session.
 */
function QuoteSheet({
  instrument,
  quote,
  low,
  high,
  armed,
  busy,
  onClose,
  onTrade,
  onChart,
  onTicket,
}: {
  instrument: Instrument | undefined;
  quote: Quote | undefined;
  low: string | null;
  high: string | null;
  armed: boolean;
  busy: string | null;
  onClose: () => void;
  onTrade: (side: 'BUY' | 'SELL') => void;
  onChart: () => void;
  onTicket: () => void;
}): React.ReactElement | null {
  const t = useT();
  const insets = useSafeAreaInsets();
  if (instrument === undefined) return null;
  const precision = instrument.pricePrecision;
  const side = (value: 'BUY' | 'SELL') => {
    const buy = value === 'BUY';
    const price = quote === undefined ? null : quote[entrySideOf(value)];
    const sending = busy === `${instrument.code}:${value}`;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t(buy ? 'common.buy' : 'common.sell')} ${instrument.code}`}
        accessibilityState={{ busy: sending, disabled: sending }}
        disabled={sending}
        onPress={() => onTrade(value)}
        style={({ pressed }) => [
          styles.sheetSide,
          {
            backgroundColor: buy ? theme.colors.positive : theme.colors.negative,
            borderColor: armed ? theme.colors.warning : 'transparent',
            opacity: sending ? 0.55 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text style={styles.sheetSideLabel}>
          {armed ? '⚡ ' : ''}
          {t(buy ? 'common.BUY' : 'common.SELL')}
        </Text>
        <Text style={styles.sheetSidePrice} numberOfLines={1} adjustsFontSizeToFit>
          {price === null ? '—' : showPrice(price, precision)}
        </Text>
      </Pressable>
    );
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={styles.backdrop}
        accessibilityLabel={t('common.cancel')}
        onPress={onClose}
      />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + theme.spacing(2) }]}>
        <View style={styles.grabber} />
        <View style={styles.sheetHead}>
          <InstrumentBadge code={instrument.code} size={40} />
          <View style={{ flex: 1 }}>
            <Text style={styles.sheetCode}>{instrument.code}</Text>
            <Text style={styles.sheetName} numberOfLines={1}>
              {instrument.description}
            </Text>
          </View>
        </View>
        <View style={styles.sheetSides}>
          {side('SELL')}
          {side('BUY')}
        </View>
        {armed ? <Text style={styles.sheetArmed}>{t('quotes.armedHint')}</Text> : null}
        <View style={styles.sheetFacts}>
          <Fact
            label={t('ticket.spread')}
            value={
              quote === undefined ? '—' : (spreadPoints(quote.spread, precision) ?? quote.spread)
            }
          />
          <Fact label="L" value={low === null ? '—' : showPrice(low, precision)} />
          <Fact label="H" value={high === null ? '—' : showPrice(high, precision)} />
          <Fact
            label={t('quotes.session')}
            value={
              instrument.sessionOpen
                ? t('quotes.open')
                : instrument.market === undefined
                  ? t('market.closed')
                  : marketLabel(instrument.market, t)
            }
          />
        </View>
        <View style={styles.sheetActions}>
          <Pressable accessibilityRole="button" onPress={onChart} style={styles.sheetAction}>
            <Icon name="chart" color={theme.colors.text} size={18} />
            <Text style={styles.sheetActionText}>{t('quotes.chart')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onTicket} style={styles.sheetAction}>
            <Icon name="trade" color={theme.colors.text} size={18} />
            <Text style={styles.sheetActionText}>{t('quotes.newOrder')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function Fact({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  list: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(0.5),
    marginTop: -theme.spacing(1),
    marginBottom: theme.spacing(0.5),
    minHeight: 40,
  },
  tabs: { gap: theme.spacing(2), paddingRight: theme.spacing(1) },
  tab: { paddingTop: 8, alignItems: 'center' },
  tabText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  tabTextOn: { color: theme.colors.text },
  tabLine: {
    height: 2,
    alignSelf: 'stretch',
    marginTop: 6,
    borderRadius: 1,
    backgroundColor: 'transparent',
  },
  tabLineOn: { backgroundColor: theme.colors.accent },
  search: {
    flex: 1,
    fontFamily: theme.font.regular,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    color: theme.colors.text,
    minHeight: 38,
    paddingHorizontal: theme.spacing(1.5),
    fontSize: theme.type.body,
  },
  barButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  barGlyph: { color: theme.colors.textMuted, fontSize: 22, lineHeight: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    paddingVertical: theme.spacing(1.25),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  pressed: { backgroundColor: theme.colors.surfaceRaised },
  instrument: { flex: 1, minWidth: 0 },
  change: { fontFamily: theme.font.medium, fontSize: theme.type.label },
  code: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.title,
    marginTop: 1,
  },
  meta: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: 2,
  },
  right: { alignItems: 'flex-end' },
  prices: { flexDirection: 'row', gap: theme.spacing(1.5) },
  big: { flexDirection: 'row', alignItems: 'flex-end' },
  bigHead: { fontFamily: theme.font.semibold, fontSize: theme.type.title, lineHeight: 26 },
  bigPips: { fontFamily: theme.font.bold, fontSize: 28, lineHeight: 32 },
  bigTail: {
    fontFamily: theme.font.semibold,
    fontSize: theme.type.label,
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  bigEmpty: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textFaint,
    fontSize: theme.type.title,
  },
  rangeRow: { flexDirection: 'row', gap: theme.spacing(1.5), marginTop: 2 },
  range: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  tableHead: { minHeight: 34 },
  th: { fontFamily: theme.font.medium, color: theme.colors.textMuted, fontSize: theme.type.small },
  num: { flex: 1, textAlign: 'right', paddingLeft: theme.spacing(1) },
  spreadCol: { width: 44, textAlign: 'right' },
  tableInstrument: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  tableCode: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.small },
  tablePrice: { fontFamily: theme.font.medium, fontSize: theme.type.body },
  tableSpread: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.lg + 4,
    borderTopRightRadius: theme.radius.lg + 4,
    paddingHorizontal: theme.spacing(2),
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.borderStrong,
    marginVertical: theme.spacing(1),
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    marginBottom: theme.spacing(2),
  },
  sheetCode: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading,
  },
  sheetName: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  sheetSides: { flexDirection: 'row', gap: theme.spacing(1) },
  sheetSide: {
    flex: 1,
    minHeight: 64,
    borderRadius: theme.radius.md,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSideLabel: {
    fontFamily: theme.font.bold,
    color: 'rgba(255,255,255,0.9)',
    fontSize: theme.type.label,
    letterSpacing: 1,
  },
  sheetSidePrice: { fontFamily: theme.font.bold, color: '#FFFFFF', fontSize: theme.type.heading },
  sheetArmed: {
    fontFamily: theme.font.medium,
    color: theme.colors.warning,
    fontSize: theme.type.label,
    textAlign: 'center',
    marginTop: theme.spacing(1),
  },
  sheetFacts: {
    flexDirection: 'row',
    gap: theme.spacing(0.75),
    marginTop: theme.spacing(2),
  },
  fact: {
    flex: 1,
    backgroundColor: theme.colors.surfaceSunken,
    borderRadius: theme.radius.sm,
    paddingVertical: theme.spacing(1),
    paddingHorizontal: theme.spacing(1),
  },
  factLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
  },
  factValue: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.small,
    marginTop: 2,
  },
  sheetActions: { flexDirection: 'row', gap: theme.spacing(1), marginTop: theme.spacing(2) },
  sheetAction: {
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minHeight: theme.control.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetActionText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  status: {
    fontFamily: theme.font.regular,
    color: theme.colors.warning,
    fontSize: theme.type.label,
    marginBottom: theme.spacing(1),
    textAlign: 'center',
  },
}));
