import React, { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChartView } from '../../components/chart-view';
import { Empty, InstrumentBadge, PriceTile, Screen } from '../../components/ui';
import { spreadPoints } from '../../lib/price';
import { showPrice } from '../../lib/precisions';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';
import { useOneTap } from '../../lib/one-tap';
import { stepLots } from '../../lib/level-points';
import { useDayBars } from '../../components/sparkline';
import { changePercent } from '../../lib/spark';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';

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
  const day = useDayBars(current === null ? [] : [current]);
  const dayChange =
    current === null ? null : changePercent(day[current]?.first ?? null, quote?.bid ?? null);

  return (
    <Screen>
      {current === null ? (
        <Empty message={instruments === null ? t('common.loading') : t('quotes.none')} />
      ) : (
        <>
          {/* The instrument is chosen from its name, as TradeLocker does,
              rather than from a row of chips that cost the chart a line. */}
          <View style={styles.head}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chart.pickInstrument', { symbol: current })}
              onPress={() => setPicking(true)}
              style={({ pressed }) => [styles.picker, pressed ? { opacity: 0.7 } : null]}
            >
              <InstrumentBadge code={current} size={30} />
              <View>
                <Text style={styles.code}>
                  {current} <Text style={styles.caret}>▾</Text>
                </Text>
                <Text style={styles.sub}>
                  {quote === undefined
                    ? '—'
                    : `${t('quotes.spreadShort')} ${spreadPoints(quote.spread, precision) ?? quote.spread}`}
                </Text>
              </View>
            </Pressable>
            <View style={{ flex: 1 }} />
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[styles.last, { writingDirection: NUMERIC_DIRECTION }]}>
                {quote === undefined ? '—' : showPrice(quote.bid, precision)}
              </Text>
              {dayChange === null ? null : (
                <Text
                  style={[
                    styles.dayChange,
                    {
                      color: dayChange.startsWith('-')
                        ? theme.colors.negative
                        : theme.colors.positive,
                    },
                  ]}
                >
                  {dayChange}
                </Text>
              )}
            </View>
          </View>
          <ChartView symbol={current} />
          <View style={styles.actions}>
            <PriceTile
              compact
              side="SELL"
              label={t('common.SELL')}
              price={quote?.bid ?? null}
              precision={current === null ? undefined : grids[current]?.precision}
              armed={oneTap.armed}
              busy={oneTap.busy === `${current}:SELL`}
              accessibilityLabel={`${t('common.sell')} ${current}`}
              onPress={() => press(current, 'SELL')}
            />
            <View style={styles.lots}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('ticket.decrease')}
                onPress={() => oneTap.setLots(stepLots(oneTap.lots, grids[current] ?? null, -1))}
                style={styles.lotsButton}
              >
                <Text style={styles.lotsGlyph}>−</Text>
              </Pressable>
              <View style={{ alignItems: 'center' }}>
                <TextInput
                  value={oneTap.lots}
                  onChangeText={oneTap.setLots}
                  keyboardType="decimal-pad"
                  accessibilityLabel={t('oneTap.lots')}
                  style={styles.lotsInput}
                />
                <Text style={styles.lotsLabel}>{t('oneTap.lots')}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('ticket.increase')}
                onPress={() => oneTap.setLots(stepLots(oneTap.lots, grids[current] ?? null, 1))}
                style={styles.lotsButton}
              >
                <Text style={styles.lotsGlyph}>+</Text>
              </Pressable>
            </View>
            <PriceTile
              compact
              side="BUY"
              label={t('common.BUY')}
              price={quote?.ask ?? null}
              precision={current === null ? undefined : grids[current]?.precision}
              armed={oneTap.armed}
              busy={oneTap.busy === `${current}:BUY`}
              accessibilityLabel={`${t('common.buy')} ${current}`}
              onPress={() => press(current, 'BUY')}
            />
          </View>
        </>
      )}
      <Modal
        visible={picking}
        transparent
        animationType="slide"
        onRequestClose={() => setPicking(false)}
      >
        <Pressable
          style={styles.backdrop}
          accessibilityLabel={t('common.cancel')}
          onPress={() => setPicking(false)}
        />
        <View style={styles.sheet}>
          <View style={styles.grabber} />
          <FlatList
            data={instruments ?? []}
            keyExtractor={(code) => code}
            renderItem={({ item: code }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={code}
                accessibilityState={{ selected: code === current }}
                onPress={() => {
                  setSymbol(code);
                  setPicking(false);
                }}
                style={({ pressed }) => [
                  styles.pickRow,
                  code === current ? styles.pickRowActive : null,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <InstrumentBadge code={code} size={28} />
                <Text style={styles.pickCode}>{code}</Text>
                <View style={{ flex: 1 }} />
                <Text style={styles.pickPrice}>
                  {quotes[code] === undefined
                    ? '—'
                    : showPrice(quotes[code].bid, grids[code]?.precision)}
                </Text>
              </Pressable>
            )}
          />
        </View>
      </Modal>
    </Screen>
  );
}

const styles = themedStyles(() => ({
  picker: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  caret: { color: theme.colors.textMuted, fontSize: theme.type.small },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    maxHeight: '70%',
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.lg,
    borderTopRightRadius: theme.radius.lg,
    paddingBottom: theme.spacing(3),
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.borderStrong,
    marginVertical: theme.spacing(1),
  },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    paddingHorizontal: theme.spacing(2),
    minHeight: theme.control.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  pickRowActive: { backgroundColor: theme.colors.accentTint },
  pickCode: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.body },
  pickPrice: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    marginBottom: theme.spacing(1),
  },
  code: { fontFamily: theme.font.heavy, color: theme.colors.text, fontSize: theme.type.title },
  sub: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: 4,
  },
  dayChange: { fontFamily: theme.font.monoBold, fontSize: theme.type.label, marginTop: 2 },
  last: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.text,
    fontSize: theme.type.heading,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing(0.75),
    marginTop: theme.spacing(0.75),
    marginBottom: theme.spacing(1),
  },
  lots: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  },
  lotsButton: {
    width: 28,
    minHeight: theme.control.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lotsGlyph: {
    fontFamily: theme.font.medium,
    color: theme.colors.text,
    fontSize: theme.type.title,
  },
  lotsInput: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    textAlign: 'center',
    width: 46,
    padding: 0,
  },
  lotsLabel: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
  },
}));
