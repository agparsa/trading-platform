'use client';

import { useCallback, useEffect, useState } from 'react';

/** A remembered on/off, per browser. Storage that throws or is empty means "off". */
export function useStoredFlag(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      setOn(window.localStorage.getItem(key) === '1');
    } catch {
      // Private window or blocked storage: the default stands.
    }
  }, [key]);
  const set = useCallback(
    (next: boolean) => {
      setOn(next);
      try {
        window.localStorage.setItem(key, next ? '1' : '0');
      } catch {
        // Not remembered; it still works for this visit.
      }
    },
    [key],
  );
  return [on, set];
}
