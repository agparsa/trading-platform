import { describe, expect, it } from 'vitest';
import { withClosed, withLevels } from './confirmed-answers';

const row = (id: string) => ({
  id,
  volume: '0.10',
  stopLoss: null as string | null,
  takeProfit: null as string | null,
  trailingStopDistance: null as string | null,
});

describe('a close the server has answered', () => {
  it('takes the position off the list, and only that one', () => {
    const rows = withClosed(
      [row('a'), row('b')],
      [{ positionId: 'a', fullyClosed: true, remainingVolume: '0' }],
    );
    expect(rows?.map((one) => one.id)).toEqual(['b']);
  });

  it('of a part leaves what is left of it', () => {
    const rows = withClosed(
      [row('a')],
      [{ positionId: 'a', fullyClosed: false, remainingVolume: '0.04' }],
    );
    expect(rows).toEqual([{ ...row('a'), volume: '0.04' }]);
  });

  it('changes nothing when nothing was closed, or the list is not there yet', () => {
    const rows = [row('a')];
    expect(withClosed(rows, [])).toBe(rows);
    expect(
      withClosed(undefined, [{ positionId: 'a', fullyClosed: true, remainingVolume: '0' }]),
    ).toBeUndefined();
  });
});

it('puts the levels the server confirmed on their position', () => {
  const rows = withLevels([row('a'), row('b')], {
    positionId: 'b',
    stopLoss: '4500.00',
    takeProfit: null,
    trailingStopDistance: null,
  });
  expect(rows).toEqual([row('a'), { ...row('b'), stopLoss: '4500.00' }]);
});
