import { useMemo } from 'react';
import { useInstruments } from './instruments';
import { fixPrice } from './price';
import { groupDigits } from './format';

type Precisions = Readonly<Record<string, number>>;

/** Each instrument's decimals, by code; empty until the instruments are read. */
export function usePrecisions(): Precisions {
  const instruments = useInstruments();
  return useMemo(
    () => Object.fromEntries((instruments ?? []).map((row) => [row.code, row.pricePrecision])),
    [instruments],
  );
}

/** A price as the screens show it: the instrument's decimals, grouped. */
export function showPrice(value: string, precision: number | undefined): string {
  return groupDigits(fixPrice(value, precision));
}
