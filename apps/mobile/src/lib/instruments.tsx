import { useEffect, useState } from 'react';
import type { SymbolSpec } from '@tp/financial-core';
import type { MarketStatusDto } from '@tp/shared-types';
import { useSession } from './session';

/** `/symbols` returns the contract terms, and whether the session is open now. */
export interface Instrument extends SymbolSpec {
  readonly category: string | null;
  /** As it was when the list was read; a screen about one instrument asks again. */
  readonly sessionOpen: boolean;
  /** Why the market is shut, and when it is not (§36). Absent on an older API. */
  readonly market?: MarketStatusDto;
}

/**
 * The instruments and their terms, read once per signed-in client.
 *
 * Keyed by the API client rather than held globally: a firm can set its own
 * terms, and signing in elsewhere gives a new client and a fresh read. A failed
 * read is not kept, so the next screen tries again.
 */
const loaded = new WeakMap<object, Promise<readonly Instrument[]>>();

export function useInstruments(): readonly Instrument[] | null {
  const { api } = useSession();
  const [rows, setRows] = useState<readonly Instrument[] | null>(null);
  useEffect(() => {
    let current = true;
    let request = loaded.get(api);
    if (request === undefined) {
      request = api.get<Instrument[]>('/symbols');
      request.catch(() => loaded.delete(api));
      loaded.set(api, request);
    }
    request
      .then((next) => {
        if (current) setRows(next);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api]);
  return rows;
}
