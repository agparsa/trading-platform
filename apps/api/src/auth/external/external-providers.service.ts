import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  API_VERSION,
  DomainError,
  EXTERNAL_PROVIDERS,
  TradingErrorCode,
  type ExternalProvider,
} from '@tp/shared-types';
import type { Env } from '../../config/env.schema';
import { AppleAdapter } from './apple.adapter';
import { FacebookAdapter } from './facebook.adapter';
import { GoogleAdapter } from './google.adapter';
import { IdentityHttp } from './identity-http';
import type { IdentityProviderAdapter } from './identity-provider';

/**
 * The providers this deployment holds keys for.
 *
 * One without keys does not exist: it is not offered, not listed and not
 * routable, so a person is never shown a button that cannot work. Half a set of
 * keys is refused at boot (`env.schema.ts`), where somebody is looking.
 */
@Injectable()
export class ExternalProviders {
  private readonly adapters = new Map<ExternalProvider, IdentityProviderAdapter>();

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    http: IdentityHttp,
    jwt: JwtService,
  ) {
    const env = <K extends keyof Env>(key: K): Env[K] => config.get(key, { infer: true });

    const [googleId, googleSecret] = [env('GOOGLE_CLIENT_ID'), env('GOOGLE_CLIENT_SECRET')];
    if (googleId !== undefined && googleSecret !== undefined) {
      this.adapters.set(
        'google',
        new GoogleAdapter({ id: googleId, secret: googleSecret }, http, jwt),
      );
    }

    const [servicesId, teamId, keyId, privateKey] = [
      env('APPLE_SERVICES_ID'),
      env('APPLE_TEAM_ID'),
      env('APPLE_KEY_ID'),
      env('APPLE_PRIVATE_KEY'),
    ];
    if (
      servicesId !== undefined &&
      teamId !== undefined &&
      keyId !== undefined &&
      privateKey !== undefined
    ) {
      this.adapters.set(
        'apple',
        new AppleAdapter({ servicesId, teamId, keyId, privateKey }, http, jwt),
      );
    }

    const [appId, appSecret] = [env('FACEBOOK_APP_ID'), env('FACEBOOK_APP_SECRET')];
    if (appId !== undefined && appSecret !== undefined) {
      this.adapters.set('facebook', new FacebookAdapter({ id: appId, secret: appSecret }, http));
    }
  }

  /** In the order they are shown everywhere. */
  available(): readonly ExternalProvider[] {
    return EXTERNAL_PROVIDERS.filter((id) => this.adapters.has(id));
  }

  require(id: ExternalProvider): IdentityProviderAdapter {
    const adapter = this.adapters.get(id);
    if (adapter === undefined) {
      throw new DomainError(
        TradingErrorCode.RESOURCE_NOT_FOUND,
        'That way of signing in is not offered here',
        { provider: id },
      );
    }
    return adapter;
  }

  /**
   * Where the provider sends the person back to: the address registered with
   * it, character for character. Built from configuration and never from the
   * request, whose host header is the caller's to write.
   */
  redirectUri(id: ExternalProvider): string {
    const own: string | undefined = this.config.get('API_PUBLIC_URL', { infer: true });
    const base: string = own ?? this.config.get('APP_PUBLIC_URL', { infer: true });
    const prefix = this.config.get('API_GLOBAL_PREFIX', { infer: true });
    return `${base.replace(/\/+$/, '')}/${prefix}/${API_VERSION}/auth/external/${id}/callback`;
  }
}
