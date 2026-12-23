import { type CanActivate, Inject, Injectable, mixin, type Type } from '@nestjs/common';
import type { Feature } from '@tp/shared-types';
import { FeaturesService } from '../../features/features.service';

/**
 * Refuses every route of a controller while a feature is switched off for the
 * firm, with `FEATURE_DISABLED`.
 *
 * On the class rather than in each handler: a whole part of the platform that a
 * firm does not use has no route that should answer, and one added next year is
 * covered the day it is written. A single action inside a part that is on asks
 * `FeaturesService.assertEnabled` where it happens, as a trailing stop does.
 */
export function FeatureGuard(feature: Feature): Type<CanActivate> {
  @Injectable()
  class FeatureSwitchedOn implements CanActivate {
    constructor(@Inject(FeaturesService) private readonly features: FeaturesService) {}

    async canActivate(): Promise<boolean> {
      await this.features.assertEnabled(feature);
      return true;
    }
  }
  return mixin(FeatureSwitchedOn);
}
