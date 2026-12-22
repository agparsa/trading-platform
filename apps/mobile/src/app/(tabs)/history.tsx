import { useAccounts } from '../../lib/accounts';
import { fixPrice } from '../../lib/price';
import { showPrice, usePrecisions } from '../../lib/precisions';
import { clockTime, dayHeading, groupDigits, shortMoment } from '../../lib/format';
import { AccountPicker } from '../../components/account-picker';
import { useLiveBook } from '../../lib/live';
import { listRow } from '../../lib/surfaces';
import { Curve } from '../../components/curve';
import { useDockSpace } from '../../components/dock';
import { Ring } from '../../components/ring';
import { Stage } from '../../components/stage';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSession } from '../../lib/session';
import {
  Empty,
  ErrorNote,
  InstrumentBadge,
  Screen,
  Segmented,
  SideTag,
  SkeletonRows,
} from '../../components/ui';
import { Icon } from '../../components/icons';
import { ShareTradeSheet } from '../../components/share-card';
import { groupByDay, heldFor, runningNet, winRate, type TradeDay } from '../../lib/history-view';
import { useT } from '../../lib/i18n';
import { MESSAGES, type MessageKey, type Translate } from '../../lib/messages';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { formatSigned, signColor, theme, themedStyles } from '../../lib/theme';
import { performanceSummary, type PerformanceSummaryInput } from '../../lib/performance-summary';

interface Trade {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  entryPrice: string;
  exitPrice: string;
  grossPnl: string;
  commission: string;
  swap: string;
  netPnl: string;
  closeReason: string;
  entryTime: string;
  exitTime: string;
}

/**
 * Closed trades, with the costs shown separately.
 *
 * Net P&L is the number that matters, but showing only the net hides where it
 * went. A trader whose gross was positive and whose net was not should be able
 * to see that it was commission, and how much — that is the difference between
 * a strategy that does not work and a size that does not.
 */
type Period = '3M' | '1Y' | 'ALL';
const PERIOD_DAYS: Record<Period, number | null> = { '3M': 92, '1Y': 366, ALL: null };

export default function History(): React.ReactElement {
  const precisions = usePrecisions();
  const t = useT();
  const { api } = useSession();
  // One account for the whole app, chosen by the trader rather than by the
  // order the server happened to list them in. See lib/accounts.tsx.
  const { selected: account } = useAccounts();
  // Moves when a position closes — which is what adds a row here.
  const { versions } = useLiveBook();
  const [period, setPeriod] = useState<Period>('3M');
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [performance, setPerformance] = useState<PerformanceSummaryInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  /** The trade whose card is on screen. */
  const [sharing, setSharing] = useState<Trade | null>(null);

  const load = useCallback(async () => {
    try {
      if (account === null) {
        setTrades([]);
        return;
      }
      setTrades(
        await api.get<Trade[]>('/trades', { query: { accountId: account.id, limit: 100 } }),
      );
      // Its own catch: the list is worth showing without the summary.
      setPerformance(
        await api
          .get<PerformanceSummaryInput>(`/accounts/${account.id}/performance`, {
            query: { period },
          })
          .catch(() => null),
      );
      setError(null);
    } catch {
      setError(t('history.loadFailed'));
    }
  }, [api, account, t, period]);

  useEffect(() => {
    void load();
  }, [load, versions.trades]);

  // The list follows the period the summary is for.
  const inPeriod = useMemo(() => {
    const span = PERIOD_DAYS[period];
    const since = span === null ? 0 : Date.now() - span * 86_400_000;
    return (trades ?? []).filter((trade) => Date.parse(trade.exitTime) >= since);
  }, [trades, period]);
  const days = useMemo(() => groupByDay(inPeriod), [inPeriod]);
  /**
   * The line is drawn from the trades on this screen, and only when they are
   * all of the period's: the list holds the last hundred, and a line that
   * began part-way would not end at the sum above it.
   */
  const line = useMemo(
    () =>
      performance !== null && performance.trades.total === inPeriod.length
        ? runningNet(inPeriod)
        : null,
    [inPeriod, performance],
  );
  const dockSpace = useDockSpace();

  const dayLabel = (day: TradeDay<Trade>) =>
    day.when === 'today'
      ? t('history.today')
      : day.when === 'yesterday'
        ? t('history.yesterday')
        : dayHeading(day.day);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface }}>
      <Stage title={t('tab.history')} sheet="surface" arc={false}>
        <View style={styles.periods}>
          <Segmented<Period>
            ink
            value={period}
            onChange={setPeriod}
            options={[
              { value: '3M', label: t('history.period.3M') },
              { value: '1Y', label: t('history.period.1Y') },
              { value: 'ALL', label: t('history.period.ALL') },
            ]}
          />
        </View>
        {performance === null || performance.trades.total === 0 ? null : (
          <Result input={performance} line={line} />
        )}
      </Stage>
      <Screen flush>
        <AccountPicker />
        {error === null ? null : (
          <View style={{ paddingHorizontal: theme.spacing(2) }}>
            <ErrorNote message={error} />
          </View>
        )}
        <SectionList
          sections={days.map((day) => ({ day, data: [...day.trades] }))}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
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
          ListHeaderComponent={
            performance === null || performance.trades.total === 0 ? null : (
              <Facts input={performance} />
            )
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.dayHead}>
              <Text style={styles.dayLabel}>{dayLabel(section.day)}</Text>
              <Text style={[styles.dayNet, { color: signColor(section.day.net) }]}>
                {formatSigned(groupDigits(section.day.net))}
              </Text>
            </View>
          )}
          ListEmptyComponent={
            trades === null ? (
              <SkeletonRows label={t('common.loading')} />
            ) : (
              <Empty art="history" message={t('history.none')} hint={t('history.noneHint')} />
            )
          }
          renderItem={({ item }) => {
            const px = (value: string) => showPrice(value, precisions[item.symbol]);
            return (
              <View style={[styles.row, open === item.id ? styles.rowOpen : null]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open === item.id }}
                  onPress={() => setOpen(open === item.id ? null : item.id)}
                  style={({ pressed }) => [
                    styles.rowBody,
                    open === item.id ? { alignItems: 'flex-start' } : null,
                    pressed ? { opacity: 0.7 } : null,
                  ]}
                >
                  <InstrumentBadge code={item.symbol} size={38} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.top}>
                      <Text style={styles.symbol}>{item.symbol}</Text>
                      <SideTag
                        side={item.side}
                        label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                      />
                      <View style={{ flex: 1 }} />
                      <Text
                        style={[
                          styles.net,
                          { color: signColor(item.netPnl), writingDirection: NUMERIC_DIRECTION },
                        ]}
                      >
                        {formatSigned(groupDigits(fixPrice(item.netPnl, 2)))}
                      </Text>
                    </View>
                    <View style={styles.line}>
                      <Text
                        style={[styles.detail, { writingDirection: NUMERIC_DIRECTION }]}
                        numberOfLines={1}
                      >
                        {px(item.entryPrice)} → {px(item.exitPrice)}
                      </Text>
                      <View style={{ flex: 1 }} />
                      <Text style={styles.when}>{clockTime(item.exitTime)}</Text>
                    </View>
                    {open === item.id ? (
                      /* Where the net came from. Hiding the costs hides the
                     difference between a strategy that does not work and a
                     size that does not. */
                      <View style={styles.more}>
                        <View style={styles.moreHead}>
                          <Text style={[styles.reason, reasonStyle(item.closeReason)]}>
                            {reasonWords(item.closeReason, t)}
                          </Text>
                          <Text style={styles.when}>
                            {t('history.held', { time: heldFor(item.entryTime, item.exitTime) })}
                          </Text>
                        </View>
                        <Fact
                          label={t('history.gross')}
                          value={formatSigned(groupDigits(fixPrice(item.grossPnl, 2)))}
                        />
                        <Fact
                          label={t('history.commission')}
                          value={groupDigits(fixPrice(item.commission, 2))}
                        />
                        <Fact
                          label={t('history.swap')}
                          value={groupDigits(fixPrice(item.swap, 2))}
                        />
                        <Fact
                          label={t('history.opened')}
                          value={shortMoment(item.entryTime, true)}
                        />
                        <Fact
                          label={t('history.closed')}
                          value={shortMoment(item.exitTime, true)}
                        />
                      </View>
                    ) : null}
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('share.open', { symbol: item.symbol })}
                  hitSlop={8}
                  onPress={() => setSharing(item)}
                  style={({ pressed }) => [styles.share, pressed ? { opacity: 0.6 } : null]}
                >
                  <Icon name="share" color={theme.colors.accent} size={16} />
                </Pressable>
              </View>
            );
          }}
        />
        {sharing === null ? null : (
          <ShareTradeSheet
            trade={sharing}
            leverage={account?.leverage ?? null}
            onClose={() => setSharing(null)}
          />
        )}
      </Screen>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={[styles.factValue, { writingDirection: NUMERIC_DIRECTION }]}>{value}</Text>
    </View>
  );
}

/** A stop that fired reads red, a target blue; anything else stays quiet. */
function reasonStyle(reason: string) {
  if (reason === 'TAKE_PROFIT')
    return { color: theme.colors.profit, backgroundColor: theme.colors.profitTint };
  if (reason === 'STOP_LOSS' || reason === 'TRAILING_STOP' || reason === 'LIQUIDATION') {
    return { color: theme.colors.negative, backgroundColor: theme.colors.sellTint };
  }
  return { color: theme.colors.textMuted, backgroundColor: theme.colors.surfaceRaised };
}

function reasonWords(reason: string, t: Translate): string {
  const key = `reason.${reason}`;
  return key in MESSAGES.en ? t(key as MessageKey) : reason;
}

/**
 * The period's result on the stage, as the server counts it: the sum, the
 * line it drew, and the share of trades that won on the mark's ring.
 */
function Result({
  input,
  line,
}: {
  input: PerformanceSummaryInput;
  line: readonly number[] | null;
}): React.ReactElement {
  const t = useT();
  const { width } = useWindowDimensions();
  const won = input.trades.buys.profitable + input.trades.sells.profitable;
  const lost = input.trades.buys.losing + input.trades.sells.losing;
  const rate = winRate(won, lost);
  const ink = (value: string) =>
    !/[1-9]/.test(value)
      ? theme.colors.inkText
      : value.startsWith('-')
        ? theme.colors.inkDown
        : theme.colors.inkUp;
  return (
    <>
      <View style={styles.result}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.stageLabel}>{t('perf.net')}</Text>
          <Text
            style={[styles.hero, { color: ink(input.netPnl), writingDirection: NUMERIC_DIRECTION }]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {formatSigned(groupDigits(fixPrice(input.netPnl, 2)))}
          </Text>
          <Text style={styles.stageLabel}>
            {input.returnPercent === null ? null : (
              <Text style={[styles.stageStrong, { color: ink(input.returnPercent) }]}>
                {formatSigned(input.returnPercent)}%{'   '}
              </Text>
            )}
            {t('history.wonLost', { won, lost })}
          </Text>
        </View>
        {rate === null ? null : (
          <Ring size={84} stroke={8} share={won / (won + lost)} colour={theme.colors.inkUp}>
            <Text style={styles.rate}>{rate}%</Text>
            <Text style={styles.stageLabel}>{t('history.won')}</Text>
          </Ring>
        )}
      </View>
      {line === null || line.length < 3 ? null : (
        <View style={{ marginTop: theme.spacing(1.5) }}>
          <Curve
            points={line}
            width={width - theme.spacing(4)}
            height={56}
            colour={ink(input.netPnl)}
          />
        </View>
      )}
    </>
  );
}

/** How the result was made, four figures across, and what the server left out and why. */
function Facts({ input }: { input: PerformanceSummaryInput }): React.ReactElement {
  const t = useT();
  const { notes } = performanceSummary(input, t);
  const signed = (value: string | null) =>
    value === null ? '—' : formatSigned(groupDigits(fixPrice(value, 2)));
  return (
    <View style={styles.facts}>
      <View style={styles.stats}>
        <Stat label={t('perf.trades')} value={String(input.trades.total)} />
        <Stat label={t('perf.profitFactor')} value={input.profitFactor ?? '—'} />
        <Stat label={t('perf.avgWin')} value={signed(input.averageWin)} tone={input.averageWin} />
        <Stat
          label={t('perf.avgLoss')}
          value={signed(input.averageLoss)}
          tone={input.averageLoss}
        />
      </View>
      {notes.map((note) => (
        <Text key={note} style={styles.note}>
          {note}
        </Text>
      ))}
    </View>
  );
}

function Stat({
  label,
  value,
  tone = null,
}: {
  label: string;
  value: string;
  tone?: string | null;
}): React.ReactElement {
  return (
    <View style={styles.stat}>
      <Text
        style={[
          styles.statValue,
          {
            color: tone === null ? theme.colors.text : signColor(tone),
            writingDirection: NUMERIC_DIRECTION,
          },
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  periods: { marginTop: theme.spacing(1) },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    marginTop: theme.spacing(2),
  },
  stageLabel: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.label,
  },
  stageStrong: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.small + 1 },
  hero: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.hero, lineHeight: 48 },
  rate: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.inkText,
    fontSize: theme.type.title,
  },
  facts: {
    paddingHorizontal: theme.spacing(2),
    paddingBottom: theme.spacing(1),
  },
  stats: { flexDirection: 'row', gap: theme.spacing(1) },
  stat: { flex: 1, minWidth: 0 },
  statValue: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  statLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    marginTop: 1,
  },
  note: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: theme.spacing(1),
  },
  // A band across the list, so a day is found while scrolling fast.
  dayHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing(2),
    minHeight: theme.control.sm,
    backgroundColor: theme.colors.background,
  },
  dayLabel: {
    fontFamily: theme.font.bold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  dayNet: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.small + 1 },
  row: {
    ...listRow(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.5),
  },
  rowBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1.5) },
  rowOpen: { backgroundColor: theme.colors.surfaceRaised, alignItems: 'flex-start' },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  symbol: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
    letterSpacing: -0.2,
  },
  net: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  line: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1), marginTop: 3 },
  detail: {
    flexShrink: 1,
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
  },
  when: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
  },
  share: {
    width: theme.control.xs,
    height: theme.control.xs,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.accentTint,
  },
  reason: {
    fontFamily: theme.font.semibold,
    fontSize: theme.type.label,
    borderRadius: theme.radius.xs,
    paddingHorizontal: 7,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  more: { marginTop: theme.spacing(1.25), gap: 7 },
  moreHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  fact: { flexDirection: 'row', justifyContent: 'space-between' },
  factLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  factValue: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.small + 1,
  },
}));
