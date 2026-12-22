import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChartView } from '../../components/chart-view';
import { Chip, Empty, InstrumentBadge, Screen } from '../../components/ui';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { Icon } from '../../components/icons';
import { RollingFigure } from '../../components/rolling';
import { SidePair } from '../../components/side-pair';
import { Stage } from '../../components/stage';
import { LotStepper } from '../../components/stepper';
import { useAccounts } from '../../lib/accounts';
import { useLiveBook } from '../../lib/live';
import { orderRequest } from '../../lib/order-request';
import { toDecimal } from '@tp/financial-core';
import { groupDigits } from '../../lib/format';
import { fixPrice, spreadPoints } from '../../lib/price';
import { showPrice } from '../../lib/precisions';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';
import { useOneTap } from '../../lib/one-tap';
import { useDayBars } from '../../components/sparkline';
import { changePercent } from '../../lib/spark';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { formatSigned, moved, theme, themedStyles } from '../../lib/theme';

interface Instrument {
  code: string;
  enabled: boolean;
  volumeStep: string;
  minVolume: string;
  pricePrecision?: number;
}

/**
 * The chart tab: one instrument at a time, chosen from the row above it, with
 * Sell and Buy beneath. A symbol in the address (`?symbol=`) — Quotes sends
 * one — picks the instrument.
 */
export default function ChartTab(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const router = useRouter();
  const params = useLocalSearchParams<{ symbol?: string }>();
  const [instruments, setInstruments] = useState<string[] | null>(null);
  const [grids, setGrids] = useState<
    Record<string, { step: string; min: string; precision?: number | undefined }>
  >({});
  const [symbol, setSymbol] = useState<string | null>(null);

  useEffect(() => {
    void api
      .get<Instrument[]>('/symbols')
      .then((rows) => {
        const enabled = rows.filter((row) => row.enabled);
        setInstruments(enabled.map((row) => row.code));
        setGrids(
          Object.fromEntries(
            enabled.map((row) => [
              row.code,
              { step: row.volumeStep, min: row.minVolume, precision: row.pricePrecision },
            ]),
          ),
        );
      })
      .catch(() => setInstruments([]));
  }, [api]);

  useEffect(() => {
    if (typeof params.symbol === 'string' && params.symbol !== '') setSymbol(params.symbol);
  }, [params.symbol]);

  const current = symbol ?? instruments?.[0] ?? null;

  const { quotes } = useRealtimeQuotes();
  const oneTap = useOneTap();
  const press = (code: string, side: 'BUY' | 'SELL') => {
    if (oneTap.armed) void oneTap.send(code, side);
    else router.push(`/trade/${code}?side=${side}`);
  };
  const quote = current === null ? undefined : quotes[current];
  const precision = current === null ? undefined : grids[current]?.precision;
  const [picking, setPicking] = useState(false);
  const { selected: account } = useAccounts();
  const { accounts: figures } = useLiveBook();
  const floating = account === null ? null : (figures[account.id]?.floatingPnl ?? null);

  /**
   * What this size would take in margin, and its share of the free margin,
   * from the server's own preview — the figure TradeLocker shows above its
   * buttons. Refreshed when the size or instrument changes, and every few
   * seconds as the price moves; never computed here.
   */
  const [margin, setMargin] = useState<{ amount: string; percent: string } | null>(null);
  const priceBucket = quote === undefined ? 0 : Math.floor(quote.timestamp / 5_000);
  useEffect(() => {
    if (account === null || current === null || !/^\d+(\.\d+)?$/.test(oneTap.lots.trim())) {
      setMargin(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      const request = orderRequest({
        accountId: account.id,
        symbol: current,
        side: 'BUY',
        volume: oneTap.lots.trim(),
        stopLoss: '',
        takeProfit: '',
        trailingDistance: '',
      });
      void api
        .post<{ requiredMargin: string; freeMarginBefore: string; accountCurrency: string }>(
          '/orders/preview',
          request,
          { idempotencyKey: `preview:${current}:BUY:${oneTap.lots.trim()}` },
        )
        .then((answer) => {
          if (cancelled) return;
          const free = toDecimal(answer.freeMarginBefore);
          setMargin({
            amount: `${groupDigits(fixPrice(answer.requiredMargin, 2))} ${answer.accountCurrency}`,
            percent: free.greaterThan(0)
              ? toDecimal(answer.requiredMargin).div(free).mul(100).toFixed(2)
              : '—',
          });
        })
        .catch(() => {
          if (!cancelled) setMargin(null);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, account, current, oneTap.lots, priceBucket]);
  const day = useDayBars(current === null ? [] : [current]);
  const dayChange =
    current === null ? null : changePercent(day[current]?.first ?? null, quote?.bid ?? null);

  const dockSpace = useDockSpace();
  const direction = usePriceDirection(quote?.bid ?? null);
  const spread =
    quote === undefined ? null : (spreadPoints(quote.spread, precision) ?? quote.spread);
  const ink = (signed: string | null) =>
    signed === null || !/[1-9]/.test(signed)
      ? theme.colors.inkMuted
      : signed.startsWith('-')
        ? theme.colors.inkDown
        : theme.colors.inkUp;

  if (current === null) {
    return (
      <View style={{ flex: 1 }}>
        <Stage title={t('tab.chart')} sheet="surface" />
        <Screen flush>
          <Empty
            message={instruments === null ? t('common.loading') : t('quotes.none')}
            loading={instruments === null}
          />
        </Screen>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface }}>
      {/* The instrument is chosen from its name, rather than from a row of
          chips that cost the chart a line. */}
      <Stage
        sheet="surface"
        lead={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('chart.pickInstrument', { symbol: current })}
            onPress={() => setPicking(true)}
            style={({ pressed }) => [styles.picker, pressed ? { opacity: 0.7 } : null]}
          >
            <InstrumentBadge code={current} size={32} />
            <Text style={styles.code}>{current}</Text>
            <Icon name="down" color={theme.colors.inkMuted} size={18} />
          </Pressable>
        }
      >
        <View style={styles.head}>
          <View>
            <RollingFigure
              value={quote === undefined ? '—' : showPrice(quote.bid, precision)}
              size={34}
              direction={direction}
              style={{ fontFamily: theme.font.monoHeavy, color: theme.colors.inkText }}
            />
            <Text style={[styles.dayChange, { color: ink(dayChange) }]}>{dayChange ?? '—'}</Text>
          </View>
          <View style={{ flex: 1 }} />
          {/* The account's floating result, beside the price that moves it. */}
          {floating === null ? null : (
            <View style={{ alignItems: 'flex-end' }}>
              <Text
                style={[
                  styles.floating,
                  { color: ink(floating), writingDirection: NUMERIC_DIRECTION },
                ]}
              >
                {formatSigned(groupDigits(fixPrice(floating, 2)))}
              </Text>
              <Text style={styles.sub}>{t('chart.floating')}</Text>
            </View>
          )}
        </View>
      </Stage>
      <ChartView
        symbol={current}
        quote={quote === undefined ? null : { bid: quote.bid, ask: quote.ask }}
      />
      <View style={[styles.panel, { paddingBottom: dockSpace - 8 }]}>
        {/* The size, and the way to the full ticket for a level or another
            kind of order. */}
        <View style={styles.tools}>
          <LotStepper
            size="sm"
            value={oneTap.lots}
            onChange={oneTap.setLots}
            grid={grids[current] ?? null}
            label={t('oneTap.lots')}
            style={{ flex: 1 }}
          />
          <Chip
            icon="sliders"
            label="SL / TP"
            accessibilityLabel={t('screen.ticket', { symbol: current })}
            onPress={() => router.push(`/trade/${current}?side=BUY`)}
            style={styles.ticket}
          />
        </View>
        <SidePair
          bid={quote?.bid ?? null}
          ask={quote?.ask ?? null}
          spread={spread}
          precision={precision}
          labels={{ SELL: t('common.SELL'), BUY: t('common.BUY') }}
          armed={oneTap.armed}
          busy={
            oneTap.busy === `${current}:SELL`
              ? 'SELL'
              : oneTap.busy === `${current}:BUY`
                ? 'BUY'
                : null
          }
          accessibilityLabels={{
            SELL: `${t('common.sell')} ${current}`,
            BUY: `${t('common.buy')} ${current}`,
          }}
          onPress={(side) => press(current, side)}
        />
        {/* What this size would hold, from the server. The line is kept when
            there is nothing to say, so the chart above does not jump. */}
        <Text style={styles.margin}>
          {margin === null
            ? ' '
            : t('chart.initMargin', { margin: margin.amount, percent: margin.percent })}
        </Text>
      </View>
      <BottomSheet visible={picking} onClose={() => setPicking(false)}>
        <FlatList
          data={instruments ?? []}
          keyExtractor={(code) => code}
          renderItem={({ item: code }) => {
            const chosen = code === current;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={code}
                accessibilityState={{ selected: chosen }}
                onPress={() => {
                  setSymbol(code);
                  setPicking(false);
                }}
                style={({ pressed }) => [
                  styles.pickRow,
                  chosen || pressed ? styles.pickRowActive : null,
                ]}
              >
                <InstrumentBadge code={code} size={34} />
                <Text style={styles.pickCode}>{code}</Text>
                {chosen ? <Icon name="check" color={theme.colors.accent} size={18} /> : null}
                <View style={{ flex: 1 }} />
                <Text style={styles.pickPrice}>
                  {quotes[code] === undefined
                    ? '—'
                    : showPrice(quotes[code].bid, grids[code]?.precision)}
                </Text>
              </Pressable>
            );
          }}
        />
      </BottomSheet>
    </View>
  );
}

/** Which way the price last went, for its digits to roll that way. */
function usePriceDirection(price: string | null): 'up' | 'down' {
  const previous = useRef(price);
  const [last, setLast] = useState<'up' | 'down'>('up');
  const now = moved(previous.current, price) ?? last;
  useEffect(() => {
    previous.current = price;
    setLast(now);
  }, [now, price]);
  return now;
}

const styles = themedStyles(() => ({
  picker: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  code: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading + 2,
    letterSpacing: -0.5,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', marginTop: theme.spacing(0.75) },
  dayChange: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.body },
  floating: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.heading, marginTop: 6 },
  sub: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.label,
  },
  panel: { paddingHorizontal: theme.spacing(2), paddingTop: theme.spacing(1) },
  tools: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing(1),
    marginBottom: theme.spacing(1),
  },
  ticket: { borderRadius: theme.radius.md, minHeight: theme.control.md },
  margin: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    textAlign: 'center',
    marginTop: theme.spacing(0.75),
  },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    paddingHorizontal: theme.spacing(2),
    paddingVertical: theme.spacing(1.25),
  },
  pickRowActive: { backgroundColor: theme.colors.surfaceRaised },
  pickCode: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
  },
  pickPrice: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
  },
}));
