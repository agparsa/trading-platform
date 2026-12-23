'use client';

import type { Feature } from '@tp/shared-types';
import { useFeatures } from './queries';

/**
 * Whether the firm uses a part of the platform that is off unless it asks.
 *
 * Unknown reads as **off** here, which is the opposite of `quick_trading` and
 * the phone's `mobile_trading` and for the opposite reason: those are on by
 * default, and hiding one because an answer was late would take something away.
 * This is for what most firms never switch on, and a link that appears for a
 * moment and goes again is worse than one that comes in late.
 */
export function useSwitchedOn(feature: Feature): { on: boolean; known: boolean } {
  const features = useFeatures();
  return {
    on: features.data?.features[feature] === true,
    known: features.data !== undefined || features.isError,
  };
}

/** The entries of a menu this firm has: those that belong to no feature, or to one that is on. */
export function useOffered(): <T extends { readonly feature?: Feature }>(
  items: readonly T[],
) => readonly T[] {
  const on = useFeatures().data?.features;
  return (items) => items.filter((item) => item.feature === undefined || on?.[item.feature]);
}
