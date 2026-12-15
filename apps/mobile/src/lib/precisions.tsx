import { useEffect, useState } from 'react';
import { useSession } from './session';
import { fixPrice } from './price';
import { groupDigits } from './format';

type Precisions = Readonly<Record<string, number>>;

/**
 * Each instrument's decimals, read once per signed-in client.
 *
 * Keyed by the API client rather than held globally: a firm can set its own
 * terms, and signing in elsewhere gives a new client and a fresh read. A
 * failed read is not kept, so the next screen tries again.
 */
const loaded = new WeakMap<object, Promise<Precisions>>();

export function usePrecisions(): Precisions {
  const { api } = useSession();
  const [map, setMap] = useState<Precisions>({});
  useEffect(() => {
    let cancelled = false;
    let request = loaded.get(api);
    if (request === undefined) {
      request = api
        .get<Array<{ code: string; pricePrecision: number }>>('/symbols')
        .then((rows) => Object.fromEntries(rows.map((row) => [row.code, row.pricePrecision])));
      request.catch(() => loaded.delete(api));
      loaded.set(api, request);
    }
    request
      .then((next) => {
        if (!cancelled) setMap(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api]);
  return map;
}

/** A price as the screens show it: the instrument's decimals, grouped. */
export function showPrice(value: string, precision: number | undefined): string {
  return groupDigits(fixPrice(value, precision));
}
