import { describe, expect, it } from 'vitest';
import { Asking } from './asking';

describe('asking for money to move', () => {
  const asking = () => {
    let made = 0;
    return new Asking(() => `key-${(made += 1)}`);
  };

  it('keeps one key while the same thing is asked, however often', () => {
    const one = asking();
    expect(one.keyFor({ amount: '100' })).toBe('key-1');
    expect(one.keyFor({ amount: '100' })).toBe('key-1');
  });

  it('takes a new one for another amount', () => {
    const one = asking();
    one.keyFor({ amount: '100' });
    expect(one.keyFor({ amount: '1000' })).toBe('key-2');
  });

  it('takes a new one once it is done: the same amount again is a second withdrawal', () => {
    const one = asking();
    one.keyFor({ amount: '100' });
    one.done();
    expect(one.keyFor({ amount: '100' })).toBe('key-2');
  });
});
