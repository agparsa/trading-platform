import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { SheetBody } from './rows';
import { Button, Chip, Input, Segmented } from './ui';
import { awayFrom, conditionFor, isLevel, levelAt, type AlertCondition } from '../lib/alert-level';
import { Asking } from '../lib/asking';
import { useT } from '../lib/i18n';
import type { Instrument } from '../lib/instruments';
import { refusalText } from '../lib/messages';
import { showPrice } from '../lib/precisions';
import { useSession } from '../lib/session';
import { theme, themedStyles } from '../lib/theme';
import { useRealtimeQuotes } from '../lib/use-realtime-quotes';

/** A level somebody asked to be told about, and what became of it. */
export interface PriceAlert {
  id: string;
  symbol: string;
  condition: AlertCondition;
  source: 'BID' | 'ASK' | 'MID';
  price: string;
  status: string;
  note: string | null;
  expiresAt: string | null;
  triggeredAt: string | null;
  triggeredPrice: string | null;
  createdAt: string;
}

/** Around the price now: far enough to be news, near enough to be soon. */
const STEPS = ['-1', '-0.5', '0.5', '1'] as const;

/**
 * Asking to be told when a price is reached.
 *
 * Which way it has to go is worked out from where the price is, not asked. The
 * price is the bid, the one the chart draws and a long is closed at; the server
 * compares what the market printed, so a jump past the level counts as reaching it.
 */
export function AlertSheet({
  instruments,
  symbol: first,
  onSet,
}: {
  instruments: readonly Instrument[];
  /** Already chosen, when the sheet was opened from an instrument. */
  symbol: string | null;
  onSet: (alert: PriceAlert) => void;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { quotes } = useRealtimeQuotes();
  const asking = useRef(new Asking(() => Crypto.randomUUID())).current;
  const [symbol, setSymbol] = useState(first ?? instruments[0]?.code ?? '');
  const [level, setLevel] = useState('');
  const [note, setNote] = useState('');
  const [way, setWay] = useState<AlertCondition>('ABOVE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (first !== null) setSymbol(first);
  }, [first]);

  const precision = instruments.find((one) => one.code === symbol)?.pricePrecision ?? 2;
  const now = quotes[symbol]?.bid;
  const typed = level.trim();
  const condition = now === undefined ? (isLevel(typed) ? way : null) : conditionFor(typed, now);
  const away = now === undefined ? null : awayFrom(typed, now);
  const said =
    typed === ''
      ? undefined
      : !isLevel(typed)
        ? t('palerts.levelForm', { price: now === undefined ? '4600' : showPrice(now, precision) })
        : condition === null
          ? t('palerts.levelIsNow')
          : away === null
            ? undefined
            : t(condition === 'ABOVE' ? 'palerts.willRise' : 'palerts.willFall', {
                away,
                price: showPrice(typed, precision),
              });

  const set = () => {
    if (condition === null || busy) return;
    // A string, straight through: a level that has been through a float is an
    // alert at 4600 watching for 4599.9999.
    const body = { symbol, condition, price: typed, note: note.trim() === '' ? null : note.trim() };
    setBusy(true);
    setError(null);
    api
      .post<PriceAlert>('/alerts', body, { idempotencyKey: asking.keyFor(body) })
      .then((alert) => {
        asking.done();
        onSet(alert);
      })
      .catch((caught: unknown) => setError(refusalText(caught, 'palerts.setFailed', t)))
      .finally(() => setBusy(false));
  };

  return (
    <SheetBody
      title={t('palerts.sheetTitle', { symbol })}
      hint={
        now === undefined
          ? t('palerts.noPrice')
          : t('palerts.priceNow', { price: showPrice(now, precision) })
      }
      error={error}
    >
      {first !== null ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={t('palerts.pick')}
          style={styles.strip}
          contentContainerStyle={styles.chips}
        >
          {instruments.map((one) => (
            <Chip
              key={one.code}
              label={one.code}
              active={one.code === symbol}
              onPress={() => {
                setSymbol(one.code);
                setLevel('');
              }}
            />
          ))}
        </ScrollView>
      )}
      <Input
        label={t('palerts.level')}
        value={level}
        onChange={setLevel}
        keyboard="decimal-pad"
        placeholder={now === undefined ? '' : showPrice(now, precision)}
        hint={said}
        {...(typed !== '' && condition === null ? { hintTone: 'loss' as const } : {})}
      />
      {now === undefined ? (
        <View style={{ marginBottom: theme.spacing(2) }}>
          <Segmented<AlertCondition>
            value={way}
            onChange={setWay}
            options={[
              { value: 'ABOVE', label: t('palerts.rises') },
              { value: 'BELOW', label: t('palerts.falls') },
            ]}
          />
        </View>
      ) : (
        <View style={styles.steps}>
          {STEPS.map((percent) => (
            <Chip
              key={percent}
              figures
              label={`${percent.startsWith('-') ? '' : '+'}${percent}%`}
              onPress={() => setLevel(levelAt(now, percent, precision))}
              style={{ flex: 1 }}
            />
          ))}
        </View>
      )}
      <Input
        label={t('palerts.note')}
        value={note}
        onChange={(text) => setNote(text.slice(0, 280))}
        hint={t('palerts.noteHint')}
      />
      <Button label={t('palerts.set')} busy={busy} disabled={condition === null} onPress={set} />
    </SheetBody>
  );
}

const styles = themedStyles(() => ({
  strip: { marginHorizontal: -theme.spacing(2.5), marginBottom: theme.spacing(1.5) },
  chips: { gap: theme.spacing(0.75), paddingHorizontal: theme.spacing(2.5) },
  steps: {
    flexDirection: 'row',
    gap: theme.spacing(0.75),
    marginBottom: theme.spacing(2),
  },
}));
