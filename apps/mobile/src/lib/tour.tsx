import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { secureStore } from './secure-store';
import { useSession } from './session';

const DONE_KEY = 'tp.tour.done';

interface TourValue {
  readonly visible: boolean;
  /** Shows the tour again, from Settings. */
  start(): void;
  /** Closes it, and remembers on this device that it was seen. */
  finish(): void;
}

const TourContext = createContext<TourValue>({
  visible: false,
  start: () => undefined,
  finish: () => undefined,
});

/**
 * The tutorial, shown once per device after the first sign-in, and on request.
 *
 * Seen-ness is a device fact, like the appearance choice: a trader on a new
 * phone is shown where things are again.
 */
export function TourProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { signedIn } = useSession();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void secureStore
      .get(DONE_KEY)
      .then((done) => {
        if (!cancelled && done !== '1') setVisible(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  const start = useCallback(() => setVisible(true), []);
  const finish = useCallback(() => {
    setVisible(false);
    void secureStore.set(DONE_KEY, '1').catch(() => undefined);
  }, []);

  const value = useMemo(
    () => ({ visible: visible && signedIn, start, finish }),
    [visible, signedIn, start, finish],
  );
  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

export function useTour(): TourValue {
  return useContext(TourContext);
}
