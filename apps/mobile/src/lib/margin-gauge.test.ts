import { describe, expect, it } from 'vitest';
import { marginGauge } from './margin-gauge';

describe('the margin gauge', () => {
  it('marks the call a quarter along and the stop-out before it', () => {
    const gauge = marginGauge('800', '100', '50');
    expect(gauge.callAt).toBe(0.25);
    expect(gauge.stopOutAt).toBe(0.125);
    expect(gauge.fill).toBe(1);
    expect(gauge.zone).toBe('safe');
  });

  it('is in the call zone at or below the margin-call level', () => {
    expect(marginGauge('100', '100', '50').zone).toBe('call');
    expect(marginGauge('100.01', '100', '50').zone).toBe('safe');
    expect(marginGauge('75', '100', '50').fill).toBe(0.1875);
  });

  it('is at stop-out at or below the stop-out level', () => {
    expect(marginGauge('50', '100', '50').zone).toBe('stopOut');
    expect(marginGauge('-3', '100', '50').fill).toBe(0);
  });

  it('shows nothing, not 100 %, with nothing open', () => {
    expect(marginGauge(null, '100', '50')).toMatchObject({ fill: 0, zone: 'none' });
  });
});
