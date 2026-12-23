import { marketLabel } from '../../lib/market-state';
import { listRow, sunken } from '../../lib/surfaces';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSession } from '../../lib/session';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';
import { Chip, Empty, ErrorNote, InstrumentBadge, Screen, SkeletonRows } from '../../components/ui';
import { ActionTile } from '../../components/action-tile';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { SidePair } from '../../components/side-pair';
import { Stage } from '../../components/stage';
import { StarButton } from '../../components/star';
import { instrumentMark, type InstrumentFamily } from '../../lib/instrument-mark';
import type { Instrument } from '../../lib/instruments';
import { useFavourites } from '../../lib/use-favourites';
import { Sparkline, useDayBars, type DayBars } from '../../components/sparkline';
import { higherOf, lowerOf, pointsBetween, splitPips, spreadPoints } from '../../lib/price';
import { showPrice } from '../../lib/precisions';
import { Icon, type IconName } from '../../components/icons';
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

/** A family of instruments, all of them, or the ones marked with a star. */
type Shown = InstrumentFamily | 'all' | 'fav';

export default function Market(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState<Shown>('all');
  const favourites = useFavourites();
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
      (family === 'all' ||
        (family === 'fav'
          ? favourites.includes(instrument.code)
          : instrumentMark(instrument.code).family === family)) &&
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
  const dockSpace = useDockSpace();
  const opened = open === null ? undefined : (instruments ?? []).find((row) => row.code === open);
  const movers = useMovers(instruments, dayBars);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface }}>
      <Stage title={t('tab.quotes')} sheet="surface">
        <Movers
          codes={movers}
          bars={dayBars}
          quotes={quotes}
          loading={instruments === null || Object.keys(dayBars).length === 0}
          onOpen={setOpen}
        />
      </Stage>
      <Screen flush>
        {error === null ? null : (
          <View style={styles.inset}>
            <ErrorNote message={error} />
          </View>
        )}
        {status === 'live' ? null : (
          <Text style={styles.status}>
            {status === 'reconnecting' ? t('quotes.reconnecting') : t('quotes.connecting')}
          </Text>
        )}
        {/* One slim bar: the families, with search and the view on the right. */}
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
                  value === 'fav' ||
                  (instruments ?? []).some(
                    (row) => row.enabled && instrumentMark(row.code).family === value,
                  ),
              ).map((value) => (
                <Chip
                  key={value}
                  label={t(`quotes.family.${value}`)}
                  {...(value === 'fav' ? { icon: 'star' as const } : {})}
                  active={family === value}
                  onPress={() => setFamily(value)}
                />
              ))}
            </ScrollView>
          )}
          <BarButton
            icon={searching ? 'close' : 'search'}
            label={t('quotes.search')}
            onPress={() => {
              if (searching) setSearch('');
              setSearching(!searching);
            }}
          />
          <BarButton
            icon={view === 'list' ? 'table' : 'list'}
            label={view === 'list' ? t('quotes.viewTable') : t('quotes.viewList')}
            onPress={() => setView(view === 'list' ? 'table' : 'list')}
          />
        </View>
        <FlatList
          data={rows}
          keyExtractor={(item) => item.code}
          style={styles.list}
          contentContainerStyle={{ paddingBottom: dockSpace }}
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
            instruments === null ? (
              <SkeletonRows rows={8} label={t('common.loading')} />
            ) : family === 'fav' && needle === '' ? (
              <Empty
                icon="star"
                message={t('quotes.noFavourites')}
                hint={t('quotes.noFavouritesHint')}
              />
            ) : (
              <Empty art="search" message={t('quotes.none')} />
            )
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
                    <InstrumentBadge code={item.code} size={40} />
                    <View style={styles.instrument}>
                      <Text style={styles.code} numberOfLines={1}>
                        {item.code}
                      </Text>
                      {item.sessionOpen ? (
                        <Text style={styles.meta} numberOfLines={1}>
                          <Text style={[styles.change, { color: tone }]}>{pct ?? '—'}</Text>
                          {spread === null ? '' : `   ⇆ ${spread}`}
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
                    </View>
                    <View style={styles.right}>
                      {/* Each side's price over that end of the day's range. */}
                      <View style={styles.side}>
                        <TickPrice price={quote?.bid ?? null} precision={precision} big />
                        <Text style={styles.range} numberOfLines={1}>
                          L {low === null ? '—' : showPrice(low, precision)}
                        </Text>
                      </View>
                      <View style={styles.side}>
                        <TickPrice price={quote?.ask ?? null} precision={precision} big />
                        <Text style={styles.range} numberOfLines={1}>
                          H {high === null ? '—' : showPrice(high, precision)}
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
          closes={open === null ? undefined : dayBars[open]?.closes}
          rising={
            open === null ||
            changePercent(dayBars[open]?.first ?? null, quotes[open]?.bid ?? null)?.startsWith(
              '-',
            ) !== true
          }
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
          onAlert={() => {
            if (open === null) return;
            const code = open;
            setOpen(null);
            router.push(`/(tabs)/alerts?symbol=${code}&at=${Date.now()}`);
          }}
          onDetails={() => {
            if (open === null) return;
            const code = open;
            setOpen(null);
            router.push(`/instrument/${code}`);
          }}
        />
      </Screen>
    </View>
  );
}

/**
 * The instruments that have moved most since the day began, furthest first.
 * Ordered once, from the day's own bars, so a card is not pulled from under a
 * thumb by the next tick; the figure on each stays live.
 */
function useMovers(
  instruments: readonly Instrument[] | null,
  bars: Readonly<Record<string, DayBars>>,
): readonly string[] {
  return useMemo(() => {
    const share = (code: string) => {
      const day = bars[code];
      const last = day?.closes.at(-1);
      const pct = changePercent(day?.first ?? null, last === undefined ? null : String(last));
      // For the order only: the percent shown is worked in decimals.
      return pct === null ? -1 : Math.abs(parseFloat(pct));
    };
    return (instruments ?? [])
      .filter((row) => row.enabled && row.sessionOpen && bars[row.code] !== undefined)
      .map((row) => row.code)
      .sort((a, b) => share(b) - share(a))
      .slice(0, 6);
  }, [instruments, bars]);
}

/** The movers, on the stage: a name, how far, and the day's line. A press opens its sheet. */
function Movers({
  codes,
  bars,
  quotes,
  loading,
  onOpen,
}: {
  codes: readonly string[];
  bars: Readonly<Record<string, DayBars>>;
  quotes: Readonly<Record<string, Quote>>;
  loading: boolean;
  onOpen: (code: string) => void;
}): React.ReactElement | null {
  const t = useT();
  if (!loading && codes.length === 0) return null;
  return (
    <View>
      <Text style={styles.moversTitle}>{t('quotes.movers')}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.moversStrip}
        contentContainerStyle={styles.movers}
      >
        {loading
          ? [0, 1, 2].map((index) => <View key={index} style={styles.mover} />)
          : codes.map((code) => {
              const day = bars[code];
              const pct = changePercent(day?.first ?? null, quotes[code]?.bid ?? null);
              const up = pct === null || !pct.startsWith('-');
              const colour = up ? theme.colors.inkUp : theme.colors.inkDown;
              return (
                <Pressable
                  key={code}
                  accessibilityRole="button"
                  accessibilityLabel={`${code} ${pct ?? ''}`}
                  onPress={() => onOpen(code)}
                  style={({ pressed }) => [
                    styles.mover,
                    pressed ? { transform: [{ scale: 0.97 }] } : null,
                  ]}
                >
                  <View style={styles.moverHead}>
                    <InstrumentBadge code={code} size={20} />
                    <Text style={styles.moverCode} numberOfLines={1}>
                      {code}
                    </Text>
                  </View>
                  <Text style={[styles.moverPct, { color: colour }]}>{pct ?? '—'}</Text>
                  <Sparkline
                    closes={day?.closes ?? []}
                    width={104}
                    height={26}
                    up={up}
                    colour={colour}
                  />
                </Pressable>
              );
            })}
      </ScrollView>
    </View>
  );
}

function BarButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.barButton, pressed ? { opacity: 0.6 } : null]}
    >
      <Icon name={icon} color={theme.colors.text} size={18} />
    </Pressable>
  );
}

const FAMILIES: readonly Shown[] = ['fav', 'all', 'fx', 'metal', 'crypto', 'other'];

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
 * The row's sheet, as MetaTrader opens one: the instrument and its star, its live
 * SELL and BUY (sending at once with one-tap, opening the ticket otherwise), the
 * facts — spread, the day's range, the session — and the ways on from here: the
 * chart, the full ticket, a price alert, and the contract's own page.
 */
function QuoteSheet({
  instrument,
  quote,
  low,
  high,
  closes,
  rising,
  armed,
  busy,
  onClose,
  onTrade,
  onChart,
  onTicket,
  onAlert,
  onDetails,
}: {
  instrument: Instrument | undefined;
  quote: Quote | undefined;
  low: string | null;
  high: string | null;
  closes: readonly number[] | undefined;
  /** Up on the day, by the same figure the row shows. */
  rising: boolean;
  armed: boolean;
  busy: string | null;
  onClose: () => void;
  onTrade: (side: 'BUY' | 'SELL') => void;
  onChart: () => void;
  onTicket: () => void;
  onAlert: () => void;
  onDetails: () => void;
}): React.ReactElement {
  const t = useT();
  const { width } = useWindowDimensions();
  const code = instrument?.code ?? '';
  const precision = instrument?.pricePrecision;
  const spread =
    quote === undefined ? null : (spreadPoints(quote.spread, precision) ?? quote.spread);
  return (
    <BottomSheet visible={instrument !== undefined} onClose={onClose}>
      {instrument === undefined ? null : (
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <InstrumentBadge code={code} size={44} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.sheetCode}>{code}</Text>
              <Text style={styles.sheetName} numberOfLines={1}>
                {instrument.description}
              </Text>
            </View>
            <StarButton code={code} />
            <View style={styles.session}>
              <View
                style={[
                  styles.sessionDot,
                  {
                    backgroundColor: instrument.sessionOpen
                      ? theme.colors.positive
                      : theme.colors.warning,
                  },
                ]}
              />
              <Text style={styles.sessionText}>
                {instrument.sessionOpen
                  ? t('quotes.open')
                  : instrument.market === undefined
                    ? t('market.closed')
                    : marketLabel(instrument.market, t)}
              </Text>
            </View>
          </View>
          {closes === undefined || closes.length < 2 ? null : (
            <View style={styles.sheetLine}>
              <Sparkline closes={closes} width={width - theme.spacing(4)} height={64} up={rising} />
            </View>
          )}
          <View style={styles.sheetFacts}>
            <Fact
              label={t('quotes.dayLow')}
              value={low === null ? '—' : showPrice(low, precision)}
            />
            <Fact
              label={t('quotes.dayHigh')}
              value={high === null ? '—' : showPrice(high, precision)}
            />
            <Fact label={t('ticket.spread')} value={spread ?? '—'} />
          </View>
          <SidePair
            bid={quote?.bid ?? null}
            ask={quote?.ask ?? null}
            spread={spread}
            precision={precision}
            labels={{ SELL: t('common.SELL'), BUY: t('common.BUY') }}
            armed={armed}
            busy={busy === `${code}:SELL` ? 'SELL' : busy === `${code}:BUY` ? 'BUY' : null}
            accessibilityLabels={{
              SELL: `${t('common.sell')} ${code}`,
              BUY: `${t('common.buy')} ${code}`,
            }}
            onPress={onTrade}
          />
          {armed ? <Text style={styles.sheetArmed}>{t('quotes.armedHint')}</Text> : null}
          <View style={styles.sheetActions}>
            <ActionTile icon="chart" label={t('quotes.chart')} onPress={onChart} />
            <ActionTile icon="trade" label={t('quotes.order')} onPress={onTicket} />
            <ActionTile icon="bell" label={t('quotes.alert')} onPress={onAlert} />
            <ActionTile icon="info" label={t('quotes.details')} onPress={onDetails} />
          </View>
        </View>
      )}
    </BottomSheet>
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
  inset: { paddingHorizontal: theme.spacing(2) },
  moversTitle: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
    marginTop: theme.spacing(1),
    marginBottom: theme.spacing(1),
  },
  // Runs past the stage's own margins, so cards leave by the screen's edge.
  moversStrip: { marginHorizontal: -theme.spacing(2) },
  movers: { gap: theme.spacing(1), paddingHorizontal: theme.spacing(2) },
  mover: {
    width: 128,
    height: 96,
    borderRadius: theme.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: theme.colors.inkRaised,
  },
  moverHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  moverCode: {
    flex: 1,
    fontFamily: theme.font.bold,
    color: theme.colors.inkText,
    fontSize: theme.type.small,
  },
  moverPct: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title, marginTop: 4 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1),
    paddingHorizontal: theme.spacing(2),
    paddingBottom: theme.spacing(1),
  },
  tabs: { gap: theme.spacing(0.75), paddingRight: theme.spacing(1), alignItems: 'center' },
  search: {
    ...sunken(),
    flex: 1,
    fontFamily: theme.font.medium,
    color: theme.colors.text,
    minHeight: theme.control.sm,
    paddingVertical: 0,
    paddingHorizontal: theme.spacing(1.5),
    fontSize: theme.type.body,
    borderRadius: theme.radius.pill,
  },
  barButton: {
    width: theme.control.sm,
    height: theme.control.sm,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    ...listRow(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.5),
  },
  pressed: { backgroundColor: theme.colors.surfaceRaised },
  instrument: { flex: 1, minWidth: 0 },
  change: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.small },
  code: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.title,
    letterSpacing: -0.3,
  },
  meta: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.small,
    marginTop: 3,
  },
  right: { flexDirection: 'row', gap: theme.spacing(1) },
  side: { alignItems: 'flex-end', minWidth: 80 },
  big: { flexDirection: 'row', alignItems: 'flex-end' },
  bigHead: { fontFamily: theme.font.monoBold, fontSize: theme.type.body, lineHeight: 24 },
  bigPips: { fontFamily: theme.font.monoHeavy, fontSize: 25, lineHeight: 28 },
  bigTail: {
    fontFamily: theme.font.monoBold,
    fontSize: theme.type.label,
    alignSelf: 'flex-start',
    marginTop: 1,
  },
  bigEmpty: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textFaint,
    fontSize: theme.type.title,
  },
  range: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: 2,
  },
  tableRow: {
    ...listRow(),
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.control.lg,
  },
  tableHead: { minHeight: 34 },
  th: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  num: { flex: 1, textAlign: 'right', paddingLeft: theme.spacing(1) },
  spreadCol: { width: 44, textAlign: 'right' },
  tableInstrument: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  tableCode: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.small + 1,
  },
  tablePrice: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  tableSpread: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  sheet: { paddingHorizontal: theme.spacing(2) },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1.5) },
  sheetCode: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading + 2,
    letterSpacing: -0.5,
  },
  sheetName: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: 1,
  },
  session: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: theme.control.xs,
    paddingHorizontal: 12,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
  },
  sessionDot: { width: 7, height: 7, borderRadius: 4 },
  sessionText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.label,
  },
  sheetLine: { marginTop: theme.spacing(2) },
  sheetArmed: {
    fontFamily: theme.font.medium,
    color: theme.colors.warning,
    fontSize: theme.type.label,
    textAlign: 'center',
    marginTop: theme.spacing(1),
  },
  sheetFacts: {
    flexDirection: 'row',
    marginTop: theme.spacing(1.5),
    marginBottom: theme.spacing(2),
  },
  fact: { flex: 1 },
  factLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  factValue: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.title,
    marginTop: 1,
  },
  sheetActions: { flexDirection: 'row', gap: theme.spacing(1), marginTop: theme.spacing(1) },
  status: {
    fontFamily: theme.font.medium,
    color: theme.colors.warning,
    fontSize: theme.type.label,
    marginBottom: theme.spacing(1),
    textAlign: 'center',
  },
}));
