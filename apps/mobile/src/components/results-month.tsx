import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { toDecimal } from '@tp/financial-core';
import { dayOf, monthWeeks, resultsByDay, shiftMonth, type ClosedTrade } from '@tp/trading-core';
import { Icon } from './icons';
import { Row } from './rows';
import { Card, InstrumentBadge } from './ui';
import { inASquare } from '../lib/equity-view';
import { clockTime, dayHeading, groupDigits, shortDay } from '../lib/format';
import { useT } from '../lib/i18n';
import { fixPrice } from '../lib/price';
import { formatSigned, signColor, theme, themedStyles, withAlpha } from '../lib/theme';

export interface DatedTrade extends ClosedTrade {
  readonly id: string;
  readonly side: 'BUY' | 'SELL';
  readonly volume: string;
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

/**
 * The month, a day to a square: which days made money and which gave it back.
 *
 * What a trading journal is kept for. A square's colour is the day's result and
 * its depth how large that was beside the month's largest; the figure is printed
 * on it, so the colour is never the only way to read it. A press on a day lists
 * its trades underneath. The days are the trading server's, not the phone's: a
 * day here is the day its reset draws.
 */
export function ResultsMonth({
  trades,
  timeZone,
  partialBefore,
}: {
  trades: readonly DatedTrade[];
  timeZone: string;
  /** Older than this day the list of trades is not whole; `null` when all are here. */
  partialBefore: string | null;
}): React.ReactElement {
  const t = useT();
  const today = dayOf(new Date().toISOString(), timeZone);
  const days = useMemo(() => resultsByDay(trades, timeZone), [trades, timeZone]);
  const newest = [...days.keys()].sort().at(-1) ?? today;
  const oldest = [...days.keys()].sort()[0] ?? today;
  // Opens on the last month something happened in: an empty page of this month
  // says nothing to somebody back from a break.
  const [month, setMonth] = useState(newest.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);

  const inMonth = [...days].filter(([day]) => day.startsWith(month));
  const net = inMonth
    .reduce((sum, [, day]) => sum.plus(toDecimal(day.net)), toDecimal(0))
    .toFixed(2);
  // Depth of colour only; the money printed is the decimal sum.
  const largest = Math.max(1, ...inMonth.map(([, day]) => Math.abs(Number(day.net))));
  const go = (by: number) => {
    setPicked(null);
    setMonth(shiftMonth(month, by));
  };
  const list =
    picked === null
      ? []
      : trades
          .filter((trade) => dayOf(trade.exitTime, timeZone) === picked)
          .sort((a, b) => Date.parse(b.exitTime) - Date.parse(a.exitTime));
  const partial = partialBefore !== null && month <= partialBefore.slice(0, 7);

  return (
    <Card
      title={t('stats.calendar')}
      action={
        <Text style={[styles.net, { color: signColor(net) }]}>
          {formatSigned(groupDigits(net))}
        </Text>
      }
    >
      <View style={styles.head}>
        <Turn
          back
          label={t('stats.previous')}
          disabled={month <= oldest.slice(0, 7)}
          onPress={() => go(-1)}
        />
        <Text style={styles.month}>{shortDay(`${month}-15T12:00:00`).replace(/^\d+ /, '')}</Text>
        <Turn label={t('stats.next')} disabled={month >= today.slice(0, 7)} onPress={() => go(1)} />
      </View>
      <View
        style={styles.week}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {WEEKDAYS.map((name, index) => (
          <Text key={index} style={styles.weekday}>
            {name}
          </Text>
        ))}
      </View>
      {monthWeeks(month).map((week, index) => (
        <View key={index} style={styles.week}>
          {week.map((day, column) => {
            if (day === null) return <View key={column} style={styles.square} />;
            const result = days.get(day);
            const number = String(Number(day.slice(8)));
            if (result === undefined) {
              return (
                <View key={column} style={[styles.square, day === today ? styles.today : null]}>
                  <Text style={styles.number}>{number}</Text>
                </View>
              );
            }
            const value = Number(result.net);
            const depth = 0.12 + 0.38 * Math.min(1, Math.abs(value) / largest);
            const colour =
              value === 0
                ? theme.colors.surfaceRaised
                : withAlpha(value > 0 ? theme.colors.positive : theme.colors.negative, depth);
            return (
              <Pressable
                key={column}
                accessibilityRole="button"
                accessibilityState={{ selected: picked === day }}
                accessibilityLabel={`${dayHeading(day)}. ${formatSigned(groupDigits(result.net))}. ${t(
                  'stats.wonLost',
                  { won: result.won, lost: result.lost },
                )}`}
                onPress={() => setPicked(picked === day ? null : day)}
                style={({ pressed }) => [
                  styles.square,
                  { backgroundColor: colour },
                  day === today ? styles.today : null,
                  picked === day ? styles.picked : null,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <Text style={styles.number}>{number}</Text>
                <Text style={styles.figure} numberOfLines={1} adjustsFontSizeToFit>
                  {inASquare(result.net)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      {inMonth.length === 0 ? (
        <Text style={styles.note}>{t('stats.noTradesMonth')}</Text>
      ) : partial ? (
        <Text style={styles.note}>{t('stats.lastTrades', { n: trades.length })}</Text>
      ) : null}
      {picked === null || list.length === 0 ? null : (
        <View style={styles.day}>
          <Text style={styles.dayTitle}>{dayHeading(picked)}</Text>
          {list.map((trade, index) => (
            <Row
              key={trade.id}
              mark={<InstrumentBadge code={trade.symbol} size={34} />}
              tone="plain"
              title={trade.symbol}
              detail={`${t(trade.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${trade.volume}, ${clockTime(trade.exitTime)}`}
              action={
                <Text style={[styles.net, { color: signColor(trade.netPnl) }]}>
                  {formatSigned(groupDigits(fixPrice(trade.netPnl, 2)))}
                </Text>
              }
              last={index === list.length - 1}
            />
          ))}
        </View>
      )}
    </Card>
  );
}

function Turn({
  label,
  back = false,
  disabled,
  onPress,
}: {
  label: string;
  back?: boolean;
  disabled: boolean;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.turn,
        back ? { transform: [{ scaleX: -1 }] } : null,
        disabled ? { opacity: 0.3 } : pressed ? { opacity: 0.6 } : null,
      ]}
    >
      <Icon name="chevron" color={theme.colors.text} size={18} />
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  net: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing(1),
  },
  month: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  turn: {
    width: theme.control.xs,
    height: theme.control.xs,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  week: { flexDirection: 'row', gap: 4, marginBottom: 4 },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  square: {
    flex: 1,
    aspectRatio: 1,
    borderRadius: theme.radius.sm,
    padding: 4,
    borderWidth: 1.5,
    borderColor: 'transparent',
    justifyContent: 'space-between',
  },
  today: { borderColor: theme.colors.borderStrong },
  picked: { borderColor: theme.colors.text },
  number: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: 10,
    lineHeight: 12,
  },
  figure: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: 12,
    lineHeight: 14,
    textAlign: 'right',
  },
  note: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: theme.spacing(0.75),
  },
  day: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    marginTop: theme.spacing(1.25),
    paddingTop: theme.spacing(1.25),
  },
  dayTitle: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
}));
