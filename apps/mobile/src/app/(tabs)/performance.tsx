import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  dayOf,
  heldText,
  resultsBySymbol,
  summarise,
  type EquityCurvePoint,
} from '@tp/trading-core';
import { AccountPicker } from '../../components/account-picker';
import { Curve } from '../../components/curve';
import { useDockSpace } from '../../components/dock';
import { ResultsMonth, type DatedTrade } from '../../components/results-month';
import { Stage } from '../../components/stage';
import {
  Card,
  Empty,
  ErrorNote,
  Figure,
  InstrumentBadge,
  Screen,
  Segmented,
  SkeletonRows,
} from '../../components/ui';
import { shouldOfferChoice } from '../../lib/account-selection';
import { useAccounts } from '../../lib/accounts';
import { curveShape, pointNear } from '../../lib/curve-shape';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { equityView } from '../../lib/equity-view';
import { dayHeading, groupDigits, shortDay } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import type { PerformanceSummaryInput } from '../../lib/performance-summary';
import { fixPrice } from '../../lib/price';
import { useSession } from '../../lib/session';
import { formatSigned, signColor, theme, themedStyles, withAlpha } from '../../lib/theme';
import { usePull, useRead } from '../../lib/use-read';

type Period = '1W' | '1M' | '3M';

/** `/accounts/:id/equity-curve`: a point for each trading day the platform recorded. */
interface EquityCurveAnswer {
  points: readonly EquityCurvePoint[];
  maxDrawdown: string;
  maxDrawdownPercent: string | null;
  currency: string;
}

/** `/accounts/:id/performance`, with what the History tab does not show of it. */
interface PerformanceAnswer extends PerformanceSummaryInput {
  readonly days: { readonly total: number; readonly profitable: number };
  readonly months: ReadonlyArray<{ month: string; netPnl: string; trades: number }>;
  readonly timeZone: string;
}

/** The most trades one read carries; past it the oldest are not here. */
const READ = 200;
const CURVE_HEIGHT = 76;

/**
 * How the trading has gone: what the account has been worth over time, and the
 * journal under it — the month as a calendar, the instruments, the months.
 *
 * The line is the account's equity at the end of each trading day, from the
 * platform's own record. The journal adds up closed trades that can each be opened
 * and checked. A figure the server withholds is a dash here, never a nought.
 */
export default function Performance(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { accounts, selected: account } = useAccounts();
  const dockSpace = useDockSpace();
  const [period, setPeriod] = useState<Period>('1M');
  const id = account?.id ?? null;

  const equity = useRead<EquityCurveAnswer | null>(
    useCallback(
      async () =>
        id === null
          ? null
          : api.get<EquityCurveAnswer>(`/accounts/${id}/equity-curve`, { query: { period } }),
      [api, id, period],
    ),
  );
  const journal = useRead<{ trades: readonly DatedTrade[]; year: PerformanceAnswer } | null>(
    useCallback(async () => {
      if (id === null) return null;
      const [trades, year] = await Promise.all([
        api.get<DatedTrade[]>('/trades', { query: { accountId: id, limit: READ } }),
        api.get<PerformanceAnswer>(`/accounts/${id}/performance`, { query: { period: '1Y' } }),
      ]);
      return { trades, year };
    }, [api, id]),
  );
  const pull = usePull(async () => {
    await Promise.all([equity.reload(), journal.reload()]);
  });
  // A trade that closes while this is open belongs in the journal.
  const { versions } = useLiveBook();
  const { reload } = journal;
  useEffect(() => {
    if (versions.trades > 0) void reload();
  }, [versions.trades, reload]);

  const all = journal.data;
  const trades = all?.trades ?? [];
  const oldest = trades.at(-1);
  return (
    <View style={{ flex: 1 }}>
      <Stage title={t('screen.performance')} back arc={false}>
        <View style={{ marginTop: theme.spacing(1) }}>
          <Segmented<Period>
            ink
            value={period}
            onChange={setPeriod}
            options={[
              { value: '1W', label: t('stats.period.1W') },
              { value: '1M', label: t('stats.period.1M') },
              { value: '3M', label: t('stats.period.3M') },
            ]}
          />
        </View>
        <Worth answer={equity.data} currency={account?.currency ?? ''} />
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: dockSpace }}
          showsVerticalScrollIndicator={false}
          refreshControl={pull}
        >
          {/* Its own margins are a list's; on the page it lines up with the boxes. */}
          {shouldOfferChoice(accounts) ? (
            <View style={styles.accounts}>
              <AccountPicker />
            </View>
          ) : null}
          {journal.failed === null && equity.failed === null ? null : (
            <ErrorNote message={t('stats.loadFailed')} />
          )}
          {all === null ? (
            journal.failed === null ? (
              <SkeletonRows label={t('common.loading')} />
            ) : null
          ) : trades.length === 0 || oldest === undefined ? (
            <Empty art="history" message={t('stats.none')} hint={t('stats.noneHint')} />
          ) : (
            <>
              <ResultsMonth
                key={id}
                trades={trades}
                timeZone={all.year.timeZone}
                partialBefore={
                  trades.length >= READ ? dayOf(oldest.exitTime, all.year.timeZone) : null
                }
              />
              <Instruments trades={trades} />
              <Months months={all.year.months} />
              <Typical trades={trades} year={all.year} />
            </>
          )}
        </ScrollView>
      </Screen>
    </View>
  );
}

/**
 * What the account has been worth, on the stage: how far it moved in the period,
 * the line it drew, and the deepest fall on the way. A thumb on the line reads
 * the day under it in place of the period.
 */
function Worth({
  answer,
  currency,
}: {
  answer: EquityCurveAnswer | null;
  currency: string;
}): React.ReactElement {
  const t = useT();
  const { width: screen } = useWindowDimensions();
  const width = screen - theme.spacing(4);
  const points = useMemo(() => answer?.points ?? [], [answer]);
  const view = useMemo(() => equityView(points), [points]);
  const [read, setRead] = useState<number | null>(null);
  // What the gesture reads: it is made once, and the width and the days are not.
  const count = useRef(0);
  count.current = points.length;
  const widthRef = useRef(width);
  widthRef.current = width;
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => count.current > 1,
      onMoveShouldSetPanResponder: (_event, move) =>
        count.current > 1 && Math.abs(move.dx) > Math.abs(move.dy),
      onPanResponderGrant: (event) =>
        setRead(pointNear(event.nativeEvent.locationX, widthRef.current, count.current)),
      onPanResponderMove: (event) =>
        setRead(pointNear(event.nativeEvent.locationX, widthRef.current, count.current)),
      onPanResponderRelease: () => setRead(null),
      onPanResponderTerminate: () => setRead(null),
    }),
  ).current;

  const day = read === null ? undefined : points[read];
  const ink = (value: string) =>
    !/[1-9]/.test(value)
      ? theme.colors.inkText
      : value.startsWith('-')
        ? theme.colors.inkDown
        : theme.colors.inkUp;
  const colour = view === null ? theme.colors.inkAccent : ink(view.change);
  const shape = view === null ? null : curveShape(view.line, width, CURVE_HEIGHT);
  const fell = answer !== null && /[1-9]/.test(answer.maxDrawdown);

  return (
    <View style={{ marginTop: theme.spacing(1.5) }}>
      <View style={styles.heads}>
        <Text style={styles.label}>
          {day === undefined ? t('stats.change') : t('stats.on', { day: dayHeading(day.day) })}
        </Text>
        {answer === null || points.length < 2 ? null : (
          <Text style={styles.label} numberOfLines={1}>
            {fell
              ? t('stats.drawdown', {
                  amount: groupDigits(fixPrice(answer.maxDrawdown, 2)),
                  percent: answer.maxDrawdownPercent ?? '—',
                })
              : t('stats.noDrawdown')}
          </Text>
        )}
      </View>
      <View style={styles.sum}>
        <Text
          style={[
            styles.hero,
            {
              color: day === undefined ? colour : theme.colors.inkText,
              writingDirection: NUMERIC_DIRECTION,
            },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {day !== undefined
            ? groupDigits(fixPrice(day.equity, 2))
            : view === null
              ? '—'
              : formatSigned(groupDigits(view.change))}
        </Text>
        <Text style={styles.unit}>{currency}</Text>
        <View style={{ flex: 1 }} />
        {day !== undefined || view === null || view.percent === null ? null : (
          <Text style={[styles.percent, { color: colour }]}>{formatSigned(view.percent)}%</Text>
        )}
      </View>
      {view === null || shape === null || points.length < 2 ? (
        <Text style={[styles.label, { marginTop: theme.spacing(1) }]}>
          {answer === null ? ' ' : t('stats.fewDays')}
        </Text>
      ) : (
        <View style={{ marginTop: theme.spacing(1), height: CURVE_HEIGHT }} {...pan.panHandlers}>
          <View pointerEvents="none">
            <Curve points={view.line} width={width} height={CURVE_HEIGHT} colour={colour} />
            {read === null ? null : (
              <>
                <View style={[styles.thread, { left: shape.x(read) }]} />
                <View
                  style={[
                    styles.bead,
                    {
                      left: shape.x(read) - 6,
                      top: shape.y(view.line[read] ?? 0) - 6,
                      backgroundColor: colour,
                    },
                  ]}
                />
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

/** A name, what it came to, and how that stands beside the largest of its list. */
function Share({
  lead,
  title,
  detail,
  net,
  largest,
}: {
  lead?: React.ReactNode;
  title: string;
  detail: string;
  net: string;
  largest: number;
}): React.ReactElement {
  const gain = !net.startsWith('-');
  const share = Math.max(0.02, Math.min(1, Math.abs(Number(net)) / largest));
  return (
    <View style={styles.share}>
      {lead ?? null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.shareTop}>
          <Text style={styles.shareTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.shareDetail} numberOfLines={1}>
            {detail}
          </Text>
          <Text style={[styles.shareNet, { color: signColor(net) }]}>
            {formatSigned(groupDigits(fixPrice(net, 2)))}
          </Text>
        </View>
        <View style={styles.track}>
          <View
            style={{
              width: `${share * 100}%`,
              height: '100%',
              borderRadius: theme.radius.pill,
              backgroundColor: withAlpha(
                gain ? theme.colors.positive : theme.colors.negative,
                0.75,
              ),
            }}
          />
        </View>
      </View>
    </View>
  );
}

function Instruments({ trades }: { trades: readonly DatedTrade[] }): React.ReactElement {
  const t = useT();
  const rows = useMemo(() => resultsBySymbol(trades), [trades]);
  // A bar's length only; the figure beside it is the decimal sum.
  const largest = Math.max(1, ...rows.map((row) => Math.abs(Number(row.net))));
  return (
    <Card title={t('stats.bySymbol')}>
      {rows.map((row) => (
        <Share
          key={row.symbol}
          lead={<InstrumentBadge code={row.symbol} size={32} />}
          title={row.symbol}
          detail={t('stats.wonLost', { won: row.won, lost: row.lost })}
          net={row.net}
          largest={largest}
        />
      ))}
    </Card>
  );
}

function Months({ months }: { months: PerformanceAnswer['months'] }): React.ReactElement | null {
  const t = useT();
  if (months.length < 2) return null;
  const largest = Math.max(1, ...months.map((row) => Math.abs(Number(row.netPnl))));
  return (
    <Card title={t('stats.months')}>
      {[...months].reverse().map((row) => (
        <Share
          key={row.month}
          title={shortDay(`${row.month}-15T12:00:00`).replace(/^\d+ /, '')}
          detail={row.trades === 1 ? t('stats.oneTrade') : t('stats.trades', { n: row.trades })}
          net={row.netPnl}
          largest={largest}
        />
      ))}
    </Card>
  );
}

function Typical({
  trades,
  year,
}: {
  trades: readonly DatedTrade[];
  year: PerformanceAnswer;
}): React.ReactElement {
  const t = useT();
  const sums = useMemo(() => summarise(trades), [trades]);
  return (
    <Card title={t('stats.typical')}>
      <Figure text label={t('stats.held')} value={heldText(sums.heldMinutes)} />
      <Figure signed label={t('perf.avgWin')} value={year.averageWin ?? '—'} />
      <Figure signed label={t('perf.avgLoss')} value={year.averageLoss ?? '—'} />
      <Figure signed label={t('stats.best')} value={sums.best ?? '—'} />
      <Figure signed label={t('stats.worst')} value={sums.worst ?? '—'} />
      <Figure label={t('perf.profitFactor')} value={year.profitFactor ?? '—'} />
      <Figure
        last
        text
        label={t('stats.days')}
        value={t('stats.daysOf', { won: year.days.profitable, total: year.days.total })}
      />
    </Card>
  );
}

const styles = themedStyles(() => ({
  label: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
  },
  accounts: { marginHorizontal: -theme.spacing(2), marginBottom: theme.spacing(1.5) },
  heads: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing(1),
  },
  sum: { flexDirection: 'row', alignItems: 'baseline', gap: theme.spacing(1) },
  hero: {
    flexShrink: 1,
    fontFamily: theme.font.monoHeavy,
    fontSize: theme.type.hero,
    fontVariant: ['tabular-nums'],
  },
  unit: {
    fontFamily: theme.font.semibold,
    color: theme.colors.inkMuted,
    fontSize: theme.type.body,
  },
  percent: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  thread: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: theme.colors.inkRule,
  },
  bead: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: theme.radius.pill,
    borderWidth: 2,
    borderColor: theme.colors.inkText,
  },
  share: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    paddingVertical: theme.spacing(1),
  },
  shareTop: { flexDirection: 'row', alignItems: 'baseline', gap: theme.spacing(1) },
  shareTitle: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  shareDetail: {
    flex: 1,
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  shareNet: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  track: {
    height: 6,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
    overflow: 'hidden',
    marginTop: 6,
  },
}));
