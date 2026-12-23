import React, { useCallback, useRef, useState } from 'react';
import { RefreshControl, type RefreshControlProps } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { theme } from './theme';

export interface Read<T> {
  /** What was last read; `null` until the first answer. */
  readonly data: T | null;
  /** Why the last read failed, or `null`. What was read before it is still there. */
  readonly failed: unknown;
  reload(): Promise<void>;
  /** For an answer that came with an action: the list as it now is. */
  put(next: T): void;
}

/**
 * Something a screen reads from the server: when the screen is looked at, and
 * again when it is looked at again, because the screens under the tabs stay
 * where they are and what they show does not.
 *
 * A read that fails leaves what was there and says so. A slow answer to an
 * earlier question never replaces the answer to a later one. `read` is what to
 * ask, held still by its caller (`useCallback`): a new one is asked at once.
 */
export function useRead<T>(read: () => Promise<T>): Read<T> {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const asked = useRef(0);

  const reload = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const next = await read();
      if (turn !== asked.current) return;
      setData(next);
      setFailed(null);
    } catch (caught) {
      if (turn === asked.current) setFailed(caught);
    }
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const put = useCallback((next: T) => {
    asked.current += 1;
    setData(next);
    setFailed(null);
  }, []);

  return { data, failed, reload, put };
}

/** Pulling a list down asks again. */
export function usePull(reload: () => Promise<unknown>): React.ReactElement<RefreshControlProps> {
  const [refreshing, setRefreshing] = useState(false);
  return (
    <RefreshControl
      refreshing={refreshing}
      tintColor={theme.colors.textMuted}
      onRefresh={() => {
        setRefreshing(true);
        void reload().finally(() => setRefreshing(false));
      }}
    />
  );
}
