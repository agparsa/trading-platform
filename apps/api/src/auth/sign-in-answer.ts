import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { API_VERSION, type AuthTokenResponse, type SignInResponse } from '@tp/shared-types';
import type { Env } from '../config/env.schema';
import { clientAddress, type RequestWithContext } from '../common/request-context';
import type { AuthContext, LoginResult } from './auth.service';
import {
  issuesBodyRefreshToken,
  refreshCookiePath,
  setRefreshCookie,
  type CookieOptions,
} from './refresh-cookie';
import { parseDuration } from './token.service';

/**
 * How a sign-in is answered over HTTP, whatever it was made with.
 *
 * In one place because two controllers answer sign-ins — the password's and the
 * providers' — and where the refresh token goes is not something for the second
 * of them to decide again.
 */

export function contextOf(request: RequestWithContext): AuthContext {
  return {
    requestId: request.requestId,
    ipAddress: clientAddress(request),
    userAgent: request.header('user-agent'),
  };
}

/**
 * How the refresh cookie is scoped, derived from the same configuration the
 * router uses. Hard-coding the path here would let a change to the global
 * prefix silently orphan every existing session's cookie.
 */
export function refreshCookieOptions(config: ConfigService<Env, true>): CookieOptions {
  return {
    path: refreshCookiePath(config.get('API_GLOBAL_PREFIX', { infer: true }), API_VERSION),
    secure: config.get('NODE_ENV', { infer: true }) === 'production',
    maxAgeSeconds: parseDuration(config.get('JWT_REFRESH_TTL', { infer: true })),
  };
}

/** The one shape every sign-in and refresh answers with. See `AuthTokenResponse`. */
export function tokenResponse(
  pair: { accessToken: string; refreshToken: string; expiresIn: number },
  includeRefreshToken: boolean,
): AuthTokenResponse {
  return {
    accessToken: pair.accessToken,
    expiresIn: pair.expiresIn,
    ...(includeRefreshToken ? { refreshToken: pair.refreshToken } : {}),
  };
}

export function signInAnswer(
  result: LoginResult,
  exchange: {
    readonly request: RequestWithContext;
    readonly response: Response;
    readonly body: { readonly installationId?: string | null | undefined };
    readonly cookie: CookieOptions;
  },
): SignInResponse {
  if (result.kind === 'twoFactorRequired') {
    // No cookie is set and no access token is returned: nobody has signed in
    // yet. The challenge is the only thing that crosses, and on its own it
    // opens nothing.
    return {
      twoFactorRequired: true,
      challengeToken: result.challengeToken,
      expiresIn: result.expiresIn,
    };
  }
  setRefreshCookie(exchange.response, result.pair.refreshToken, exchange.cookie);
  // The refresh token is absent from the body for a browser: returning it
  // there would put it back within reach of any injected script. A native
  // client, which cannot be one, gets it — see `issuesBodyRefreshToken`.
  return tokenResponse(
    result.pair,
    issuesBodyRefreshToken(exchange.request, {
      installationId: exchange.body.installationId ?? null,
    }),
  );
}
