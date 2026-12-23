import { Asking } from '@tp/api-client';

/**
 * Orders, closes and levels. Held for the whole app rather than by a panel: the
 * same order sent again after an answer that never came is the same order, from the
 * ticket or from the chart.
 */
export const trading = new Asking({ holdForMs: 2 * 60_000 });

/** Deposits, withdrawals and transfers, which people take longer to try again. */
export const money = new Asking({ holdForMs: 10 * 60_000 });
