import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { PnlText } from './pnl-text';
import { Ring } from './ring';
import { RollingFigure } from './rolling';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { groupDigits } from '../lib/format';
import { useT } from '../lib/i18n';
import { marginGauge, type MarginZone } from '../lib/margin-gauge';
import { moved, theme, themedStyles } from '../lib/theme';

export interface AccountFigures {
  readonly equity: string;
  readonly balance: string;
  readonly floatingPnl: string;
  readonly usedMargin: string;
  readonly freeMargin: string;
  readonly marginLevel: string | null;
}

const ZONE: Record<MarginZone, () => string> = {
  none: () => theme.colors.inkMuted,
  safe: () => theme.colors.inkUp,
  call: () => theme.colors.inkWarn,
  stopOut: () => theme.colors.inkDown,
};

/**
 * What the account is worth now, on the stage: the equity large, its digits
 * rolling as the server marks it; what is floating beside it; and how far the
 * margin level is from a call, on the mark's ring, with the account's own
 * stop-out and margin-call levels marked across it. Balance, margin and what
 * is free under them.
 *
 * Every figure is the server's. The ring is drawing: the level it stands for
 * is written inside it.
 */
export function AccountStage({
  figures,
  balance,
  currency,
  levels,
}: {
  /** `undefined` until the first valuation: a dash is not a zero. */
  figures: AccountFigures | undefined;
  /** The balance from the account itself, for before the valuation arrives. */
  balance: string | undefined;
  currency: string;
  /** The account's own margin-call and stop-out levels. */
  levels: { call: string; stopOut: string } | null;
}): React.ReactElement {
  const t = useT();
  const equity = figures === undefined ? null : groupDigits(figures.equity);
  const direction = useDirection(figures?.equity ?? null);
  const gauge =
    levels === null ? null : marginGauge(figures?.marginLevel ?? null, levels.call, levels.stopOut);
  // Long balances step down a size rather than run under the ring.
  const size =
    equity === null || equity.length <= 10
      ? theme.type.hero
      : equity.length <= 13
        ? theme.type.display + 4
        : theme.type.display - 4;

  return (
    <View accessibilityLabel={t('trade.accountFigures')}>
      <View style={styles.top}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.label}>{t('account.equity')}</Text>
          <View style={styles.equityLine}>
            <RollingFigure
              value={equity ?? '—'}
              size={size}
              direction={direction}
              style={{ fontFamily: theme.font.monoHeavy, color: theme.colors.inkText }}
            />
            <Text style={styles.currency}>{currency}</Text>
          </View>
          <View style={styles.floating}>
            <PnlText
              value={figures?.floatingPnl ?? null}
              style={styles.floatingValue}
              tones={{
                up: theme.colors.inkUp,
                down: theme.colors.inkDown,
                flat: theme.colors.inkText,
              }}
            />
            <Text style={styles.label}>{t('account.floating')}</Text>
          </View>
        </View>
        <Ring
          size={96}
          stroke={9}
          share={gauge === null || gauge.zone === 'none' ? null : gauge.fill}
          colour={ZONE[gauge?.zone ?? 'none']()}
          marks={
            gauge === null
              ? []
              : [
                  { at: gauge.stopOutAt, colour: theme.colors.inkDown },
                  { at: gauge.callAt, colour: theme.colors.inkWarn },
                ]
          }
        >
          <Text style={styles.level} numberOfLines={1} adjustsFontSizeToFit>
            {figures === undefined || figures.marginLevel === null
              ? '—'
              : `${groupDigits(whole(figures.marginLevel))}%`}
          </Text>
          <Text style={styles.levelLabel}>{t('account.marginShort')}</Text>
        </Ring>
      </View>
      <View style={styles.row}>
        <Cell label={t('account.balance')} value={figures?.balance ?? balance} />
        <Cell label={t('account.margin')} value={figures?.usedMargin} />
        <Cell label={t('account.freeMargin')} value={figures?.freeMargin} />
      </View>
    </View>
  );
}

/** The level without its decimals, cut and not rounded: 99.96% is not 100%. */
function whole(level: string): string {
  return level.split('.')[0] ?? level;
}

/** Which way the figure last went, for the digits to roll that way. */
function useDirection(value: string | null): 'up' | 'down' {
  const previous = useRef(value);
  const [direction, setDirection] = useState<'up' | 'down'>('up');
  const now = moved(previous.current, value) ?? direction;
  useEffect(() => {
    previous.current = value;
    setDirection(now);
  }, [now, value]);
  return now;
}

function Cell({ label, value }: { label: string; value: string | undefined }): React.ReactElement {
  return (
    <View style={styles.cell}>
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[styles.value, { writingDirection: NUMERIC_DIRECTION }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value === undefined ? '—' : groupDigits(value)}
      </Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    marginTop: theme.spacing(1),
  },
  label: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.label,
  },
  equityLine: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  currency: {
    fontFamily: theme.font.semibold,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
    marginBottom: 9,
  },
  floating: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  floatingValue: {
    fontFamily: theme.font.monoHeavy,
    fontSize: theme.type.title,
    marginLeft: -4,
  },
  level: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.inkText,
    fontSize: theme.type.title,
    maxWidth: 66,
  },
  levelLabel: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.caption,
  },
  row: { flexDirection: 'row', gap: theme.spacing(1.5), marginTop: theme.spacing(2) },
  cell: { flex: 1, minWidth: 0 },
  value: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.inkText,
    fontSize: theme.type.body + 1,
    marginTop: 2,
  },
}));
