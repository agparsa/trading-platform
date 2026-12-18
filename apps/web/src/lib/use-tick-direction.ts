'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Which way the last tick went, for a moment, and a count of ticks.
 *
 * Direction is derived from two consecutive server prices, so it says nothing
 * the server did not. It clears itself: a stale green row would suggest the
 * market is still moving up when it has stopped. The count changes on every
 * move, so a component can key an animation on it and replay the wash.
 */
export function useTickDirection(
  value: string | undefined,
  holdMs = 400,
): { direction: 'up' | 'down' | null; tick: number } {
  const previous = useRef<string | undefined>(undefined);
  const [state, setState] = useState<{ direction: 'up' | 'down' | null; tick: number }>({
    direction: null,
    tick: 0,
  });

  useEffect(() => {
    if (value === undefined) return;
    const before = previous.current;
    previous.current = value;
    if (before === undefined || before === value) return;

    const direction = Number(value) > Number(before) ? 'up' : 'down';
    setState((now) => ({ direction, tick: now.tick + 1 }));
    const timer = setTimeout(
      () => setState((now) => (now.direction === null ? now : { ...now, direction: null })),
      holdMs,
    );
    return () => clearTimeout(timer);
  }, [value, holdMs]);

  return state;
}
