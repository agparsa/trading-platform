import { useAccounts } from '../../lib/accounts';
import { fixPrice } from '../../lib/price';
import { showPrice, usePrecisions } from '../../lib/precisions';
import { clockTime, dayHeading, groupDigits, shortMoment } from '../../lib/format';
import { AccountPicker } from '../../components/account-picker';
import { useLiveBook } from '../../lib/live';
import { box, listRow, listRowFirst, listRowLast, sunken } from '../../lib/surfaces';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSession } from '../../lib/session';
import { Empty, ErrorNote, InstrumentBadge, Screen, Segmented, SideTag } from '../../components/ui';
import { Icon } from '../../components/icons';
import { ShareTradeSheet } from '../../components/share-card';
import { groupByDay, heldFor, winRate, type TradeDay } from '../../lib/history-view';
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
  const days = useMemo(() => {
    const span = PERIOD_DAYS[period];
    const since = span === null ? 0 : Date.now() - span * 86_400_000;
    return groupByDay((trades ?? []).filter((trade) => Date.parse(trade.exitTime) >= since));
  }, [trades, period]);

  const dayLabel = (day: TradeDay<Trade>) =>
    day.when === 'today'
      ? t('history.today')
      : day.when === 'yesterday'
        ? t('history.yesterday')
        : dayHeading(day.day);

  return (
    <Screen>
      <AccountPicker />
      {error === null ? null : <ErrorNote message={error} />}
      <SectionList
        sections={days.map((day) => ({ day, data: [...day.trades] }))}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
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
          <>
            <View style={styles.periods}>
              <Segmented<Period>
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
              <Summary input={performance} period={period} />
            )}
          </>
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
            <Empty message={t('common.loading')} />
          ) : (
            <Empty art="history" message={t('history.none')} hint={t('history.noneHint')} />
          )
        }
        renderItem={({ item, index, section }) => {
          const up = !item.netPnl.startsWith('-');
          const px = (value: string) => showPrice(value, precisions[item.symbol]);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open === item.id }}
              onPress={() => setOpen(open === item.id ? null : item.id)}
              style={({ pressed }) => [
                styles.row,
                // A day's trades in one box, row under row, as positions are.
                index === 0 ? styles.rowFirst : null,
                index === section.data.length - 1 ? styles.rowLast : null,
                open === item.id ? styles.rowOpen : null,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              {/* The trade's result, at a glance, down its edge. */}
              <View
                style={[
                  styles.edge,
                  { backgroundColor: up ? theme.colors.profit : theme.colors.negative },
                ]}
              />
              <View style={{ flex: 1 }}>
                <View style={styles.top}>
                  <View style={styles.title}>
                    <InstrumentBadge code={item.symbol} size={26} />
                    <Text style={styles.symbol}>{item.symbol}</Text>
                    <SideTag
                      side={item.side}
                      label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                    />
                  </View>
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
                  <Text style={[styles.detail, { writingDirection: NUMERIC_DIRECTION }]}>
                    {px(item.entryPrice)} → {px(item.exitPrice)}
                  </Text>
                  <Text style={[styles.reason, reasonStyle(item.closeReason)]}>
                    {reasonWords(item.closeReason, t)}
                  </Text>
                  <View style={{ flex: 1 }} />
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
                <Text style={styles.when}>
                  {t('history.held', { time: heldFor(item.entryTime, item.exitTime) })} ·{' '}
                  {clockTime(item.exitTime)}
                </Text>
                {open === item.id ? (
                  /* Where the net came from. Hiding the costs hides the
                     difference between a strategy that does not work and a
                     size that does not. */
                  <View style={styles.more}>
                    <Fact
                      label={t('history.gross')}
                      value={formatSigned(groupDigits(fixPrice(item.grossPnl, 2)))}
                    />
                    <Fact
                      label={t('history.commission')}
                      value={groupDigits(fixPrice(item.commission, 2))}
                    />
                    <Fact label={t('history.swap')} value={groupDigits(fixPrice(item.swap, 2))} />
                    <Fact label={t('history.opened')} value={shortMoment(item.entryTime, true)} />
                    <Fact label={t('history.closed')} value={shortMoment(item.exitTime, true)} />
                  </View>
                ) : null}
              </View>
            </Pressable>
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

/** The period's result, as the server counts it: the figure first, then how it was made. */
function Summary({
  input,
  period,
}: {
  input: PerformanceSummaryInput;
  period: Period;
}): React.ReactElement {
  const t = useT();
  const { notes } = performanceSummary(input, t);
  const won = input.trades.buys.profitable + input.trades.sells.profitable;
  const lost = input.trades.buys.losing + input.trades.sells.losing;
  const rate = winRate(won, lost);
  const signed = (value: string | null) =>
    value === null ? '—' : formatSigned(groupDigits(fixPrice(value, 2)));
  return (
    <View style={styles.summary}>
      <Text style={styles.summaryTitle}>
        {t('perf.net')} · {t(`history.period.${period}`)}
      </Text>
      <View style={styles.heroLine}>
        <Text
          style={[
            styles.hero,
            { color: signColor(input.netPnl), writingDirection: NUMERIC_DIRECTION },
          ]}
        >
          {signed(input.netPnl)}
        </Text>
        {input.returnPercent === null ? null : (
          <Text
            style={[
              styles.returnPill,
              {
                color: signColor(input.returnPercent),
                backgroundColor: input.returnPercent.startsWith('-')
                  ? theme.colors.sellTint
                  : theme.colors.profitTint,
              },
            ]}
          >
            {formatSigned(input.returnPercent)}%
          </Text>
        )}
      </View>
      {rate === null ? null : (
        <>
          <View style={styles.rateBar}>
            <View style={[styles.rateWon, { flex: won }]} />
            <View style={[styles.rateLost, { flex: lost }]} />
          </View>
          <Text style={styles.rateText}>{t('history.winRate', { rate, won, lost })}</Text>
        </>
      )}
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
        <Text key={note} style={styles.when}>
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
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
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
    </View>
  );
}

const styles = themedStyles(() => ({
  periods: { marginBottom: theme.spacing(1.25) },
  heroLine: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1), marginTop: 2 },
  hero: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.display },
  returnPill: {
    fontFamily: theme.font.monoBold,
    fontSize: theme.type.small,
    borderRadius: theme.radius.xs,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  rateBar: {
    flexDirection: 'row',
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    gap: 2,
    marginTop: theme.spacing(1.5),
  },
  rateWon: { backgroundColor: theme.colors.profit },
  rateLost: { backgroundColor: theme.colors.negative },
  rateText: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: 6,
  },
  // Two by two: four tiles across left each label three letters wide in Inter.
  stats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing(0.75),
    marginTop: theme.spacing(1.5),
  },
  stat: {
    ...sunken(),
    flexBasis: '47%',
    flexGrow: 1,
    paddingVertical: theme.spacing(1),
    paddingHorizontal: theme.spacing(1.25),
  },
  statLabel: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
  },
  statValue: { fontFamily: theme.font.monoBold, fontSize: theme.type.body, marginTop: 2 },
  dayHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingHorizontal: 4,
    marginTop: theme.spacing(1),
    marginBottom: theme.spacing(0.75),
  },
  dayLabel: {
    fontFamily: theme.font.bold,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    letterSpacing: 0.4,
  },
  dayNet: { fontFamily: theme.font.monoBold, fontSize: theme.type.label },
  edge: { width: 3, alignSelf: 'stretch', borderRadius: 2, marginRight: theme.spacing(1.25) },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1),
    marginTop: theme.spacing(0.75),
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
    fontSize: theme.type.caption,
    borderRadius: theme.radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  more: {
    marginTop: theme.spacing(1),
    paddingTop: theme.spacing(1),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
    gap: 6,
  },
  fact: { flexDirection: 'row', justifyContent: 'space-between' },
  factLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  factValue: { fontFamily: theme.font.mono, color: theme.colors.text, fontSize: theme.type.label },
  summary: {
    ...box(),
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
    gap: theme.spacing(0.5),
  },
  summaryTitle: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  summaryValue: { fontFamily: theme.font.mono, fontSize: theme.type.body },
  row: { ...listRow(), flexDirection: 'row', padding: theme.spacing(1.5) },
  rowFirst: listRowFirst(),
  rowLast: listRowLast(),
  rowOpen: { backgroundColor: theme.colors.surfaceRaised },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75), flex: 1 },
  symbol: { fontFamily: theme.font.heavy, color: theme.colors.text, fontSize: theme.type.body },
  net: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  detail: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  costs: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    marginTop: theme.spacing(0.25),
  },
  when: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    marginTop: theme.spacing(0.5),
  },
}));
