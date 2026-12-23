import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { DomainError, Feature, FEATURE_BY_KEY, TradingErrorCode } from '@tp/shared-types';
import { describe, expect, it, vi } from 'vitest';
import type { FeaturesService } from '../features/features.service';
import { AdminKycController } from './admin-kyc.controller';
import { KycController } from './kyc.controller';

/**
 * Identity verification is a part of the platform a firm may not use. Switched
 * off, no route of it answers: not to a trader who kept an old link, and not to
 * staff. The switch is on the two classes, so a route added to either is behind
 * it without anybody remembering to put it there.
 */
type Guard = new (features: FeaturesService) => { canActivate(): Promise<boolean> };

const switchOf = (controller: object): Guard | undefined =>
  (Reflect.getMetadata(GUARDS_METADATA, controller) as Guard[] | undefined)?.[0];

describe('identity verification', () => {
  it('is off unless a firm asks for it, and the server is what refuses', () => {
    expect(FEATURE_BY_KEY[Feature.IDENTITY_VERIFICATION]).toMatchObject({
      default: false,
      enforcement: 'SERVER',
      authority: 'FIRM',
    });
  });

  it.each([
    ['the trader’s routes', KycController],
    ['the desk’s routes', AdminKycController],
  ])('is behind its switch on %s', async (_which, controller) => {
    const SwitchedOn = switchOf(controller);
    expect(SwitchedOn).toBeDefined();

    const refusal = new DomainError(TradingErrorCode.FEATURE_DISABLED, 'off');
    const assertEnabled = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValueOnce(undefined);
    const guard = new SwitchedOn!({ assertEnabled } as unknown as FeaturesService);
    await expect(guard.canActivate()).rejects.toBe(refusal);
    await expect(guard.canActivate()).resolves.toBe(true);
    expect(assertEnabled).toHaveBeenCalledWith(Feature.IDENTITY_VERIFICATION);
  });
});
