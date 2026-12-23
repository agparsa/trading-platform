import React, { useCallback } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  commissionPerLotFor,
  marginTerms,
  plain,
  tickValuePerLot,
  weeklyHours,
  type CommissionSchedule,
} from '@tp/trading-core';
import { ActionTile } from '../../components/action-tile';
import { Sparkline, useDayBars } from '../../components/sparkline';
import { Stage } from '../../components/stage';
import { StarButton } from '../../components/star';
import {
  Card,
  ErrorNote,
  Figure,
  InstrumentBadge,
  Screen,
  SkeletonRows,
} from '../../components/ui';
import { useAccounts } from '../../lib/accounts';
import { briefMoment, groupDigits } from '../../lib/format';
import { useT } from '../../lib/i18n';
import type { Instrument } from '../../lib/instruments';
import { marketLabel } from '../../lib/market-state';
import { higherOf, lowerOf, spreadPoints } from '../../lib/price';
import { showPrice } from '../../lib/precisions';
import { useSession } from '../../lib/session';
import { changePercent } from '../../lib/spark';
import { theme, themedStyles } from '../../lib/theme';
import { usePull, useRead } from '../../lib/use-read';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';

/** One instrument, with the week's trading windows the list leaves out. */
interface Detail extends Instrument {
  session: {
    timezone: string;
    windows: ReadonlyArray<{ day: number; openMinute: number; closeMinute: number }>;
  };
}

/**
 * What an instrument is, and the terms it is traded on here: what a lot of it is
 * worth, what holding it takes and costs, and when its market is open.
 *
 * Every figure is the server's, read fresh, and every derived one comes from the
 * functions the engine charges with (`@tp/trading-core`). Until this page a trader
 * on a phone could learn an instrument's commission or swap only by paying it.
 */
export default function InstrumentPage(): React.ReactElement {
  const t = useT();
  const { symbol } = useLocalSearchParams<{ symbol: string }>();
  const code = String(symbol);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { api } = useSession();
  const { selected: account } = useAccounts();
  const { quotes } = useRealtimeQuotes();
  const day = useDayBars([code])[code];
  const quote = quotes[code];

  const read = useRead<Detail>(useCallback(() => api.get<Detail>(`/symbols/${code}`), [api, code]));
  const pull = usePull(read.reload);
  const it = read.data;
  const precision = it?.pricePrecision;
  const change = changePercent(day?.first ?? null, quote?.bid ?? null);
  const falling = change !== null && change.startsWith('-');
  const low = lowerOf(day?.low, quote?.bid);
  const high = higherOf(day?.high, quote?.bid);

  return (
    <View style={{ flex: 1 }}>
      <Stage
        back
        right={<StarButton code={code} ink />}
        lead={
          <View style={styles.name}>
            <InstrumentBadge code={code} size={34} />
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Text style={styles.code} accessibilityRole="header">
                {code}
              </Text>
              <Text style={styles.description} numberOfLines={1}>
                {it?.description ?? ''}
              </Text>
            </View>
          </View>
        }
      >
        <View style={styles.price}>
          <Text style={styles.bid}>
            {quote === undefined ? '—' : showPrice(quote.bid, precision)}
          </Text>
          <Text
            style={[
              styles.change,
              {
                color:
                  change === null || !/[1-9]/.test(change)
                    ? theme.colors.inkMuted
                    : falling
                      ? theme.colors.inkDown
                      : theme.colors.inkUp,
              },
            ]}
          >
            {change ?? '—'}
          </Text>
        </View>
        {day === undefined || day.closes.length < 2 ? null : (
          <View style={{ marginTop: theme.spacing(1) }}>
            <Sparkline
              closes={day.closes}
              width={width - theme.spacing(4)}
              height={56}
              up={!falling}
              colour={falling ? theme.colors.inkDown : theme.colors.inkUp}
            />
          </View>
        )}
        <View style={styles.actions}>
          <ActionTile
            ink
            icon="chart"
            label={t('quotes.chart')}
            onPress={() => router.push(`/(tabs)/chart?symbol=${code}`)}
          />
          <ActionTile
            ink
            icon="trade"
            label={t('quotes.order')}
            onPress={() => router.push(`/trade/${code}?side=BUY`)}
          />
          <ActionTile
            ink
            icon="bell"
            label={t('quotes.alert')}
            onPress={() => router.push(`/(tabs)/alerts?symbol=${code}&at=${Date.now()}`)}
          />
        </View>
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + theme.spacing(3) }}
          showsVerticalScrollIndicator={false}
          refreshControl={pull}
        >
          {read.failed === null ? null : <ErrorNote message={t('instrument.loadFailed')} />}
          {it === null ? (
            read.failed === null ? (
              <SkeletonRows rows={5} label={t('common.loading')} />
            ) : null
          ) : (
            <>
              <Card title={t('instrument.today')}>
                <Figure
                  label={t('quotes.dayLow')}
                  value={low === null ? '—' : showPrice(low, precision)}
                />
                <Figure
                  label={t('quotes.dayHigh')}
                  value={high === null ? '—' : showPrice(high, precision)}
                />
                <Figure
                  last
                  label={t('ticket.spread')}
                  value={
                    quote === undefined
                      ? '—'
                      : (spreadPoints(quote.spread, precision) ?? quote.spread)
                  }
                />
              </Card>
              <Contract it={it} />
              <Costs
                it={it}
                leverage={account?.leverage}
                commission={account?.commission ?? null}
              />
              <Hours it={it} />
            </>
          )}
        </ScrollView>
      </Screen>
    </View>
  );
}

function Contract({ it }: { it: Detail }): React.ReactElement {
  const t = useT();
  return (
    <Card title={t('instrument.contract')}>
      <Figure
        text
        label={t('instrument.contractSize')}
        value={t('instrument.units', { size: groupDigits(plain(it.contractSize)) })}
      />
      <Figure label={t('instrument.point')} value={plain(it.tickSize)} />
      <Figure
        label={t('instrument.pointValue')}
        value={`${plain(tickValuePerLot(it))} ${it.quoteCurrency}`}
      />
      <Figure
        last
        text
        label={t('instrument.lots')}
        value={t('instrument.lotsRange', {
          min: plain(it.minVolume),
          max: plain(it.maxVolume),
          step: plain(it.volumeStep),
        })}
      />
    </Card>
  );
}

/** What this account is charged: its own leverage and its own fee schedule, not the list price. */
function Costs({
  it,
  leverage,
  commission,
}: {
  it: Detail;
  leverage: number | undefined;
  commission: CommissionSchedule;
}): React.ReactElement {
  const t = useT();
  const margin = marginTerms(it, leverage);
  const rate = commissionPerLotFor(it, { commission });
  const perLot = (amount: string) =>
    t('instrument.perLot', { amount: `${plain(amount)} ${it.quoteCurrency}` });
  return (
    <Card title={t('instrument.costs')}>
      <Figure
        text
        label={t('instrument.margin')}
        value={t('instrument.marginRate', {
          percent: (margin.charged ?? margin.instrument).replace('%', ''),
        })}
      />
      <Figure
        text
        label={t('instrument.commission')}
        value={/[1-9]/.test(rate) ? perLot(rate) : t('instrument.noCommission')}
      />
      <Figure text label={t('instrument.swapLong')} value={perLot(it.swapLongPerLot)} />
      <Figure last text label={t('instrument.swapShort')} value={perLot(it.swapShortPerLot)} />
    </Card>
  );
}

function Hours({ it }: { it: Detail }): React.ReactElement {
  const t = useT();
  const hours = weeklyHours(it.session);
  const next =
    it.market === undefined
      ? null
      : it.sessionOpen
        ? it.market.closesAt === null
          ? null
          : t('instrument.closes', {
              when: briefMoment(new Date(it.market.closesAt).toISOString()),
            })
        : it.market.opensAt === null
          ? null
          : t('instrument.opens', { when: briefMoment(new Date(it.market.opensAt).toISOString()) });
  return (
    <Card title={t('instrument.hours')}>
      <View style={styles.now}>
        <View
          style={[
            styles.dot,
            { backgroundColor: it.sessionOpen ? theme.colors.positive : theme.colors.warning },
          ]}
        />
        <Text style={styles.nowText}>
          {it.sessionOpen
            ? t('quotes.open')
            : it.market === undefined
              ? t('market.closed')
              : marketLabel(it.market, t)}
        </Text>
        {next === null ? null : <Text style={styles.next}>{next}</Text>}
      </View>
      {hours === 'none' ? (
        <Text style={styles.line}>{t('instrument.noHours')}</Text>
      ) : hours === 'always' ? (
        <Text style={styles.line}>{t('instrument.alwaysOpen')}</Text>
      ) : (
        <>
          {hours.map((line) => (
            <Text key={line} style={styles.line}>
              {line}
            </Text>
          ))}
          <Text style={styles.zone}>{t('instrument.zone', { zone: it.session.timezone })}</Text>
        </>
      )}
    </Card>
  );
}

const styles = themedStyles(() => ({
  name: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1), flexShrink: 1 },
  code: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading,
    letterSpacing: -0.5,
  },
  description: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
  },
  price: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: theme.spacing(1.25),
    marginTop: theme.spacing(1.25),
  },
  bid: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.inkText,
    fontSize: theme.type.hero,
    fontVariant: ['tabular-nums'],
  },
  change: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  actions: { flexDirection: 'row', gap: theme.spacing(1), marginTop: theme.spacing(1.75) },
  now: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: theme.spacing(1) },
  dot: { width: 8, height: 8, borderRadius: 4 },
  nowText: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  next: {
    flexShrink: 1,
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  line: {
    fontFamily: theme.font.mono,
    color: theme.colors.text,
    fontSize: theme.type.body,
    lineHeight: 24,
  },
  zone: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.5),
  },
}));
