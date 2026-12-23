import { DomainError, TradingErrorCode, type ExternalProvider } from '@tp/shared-types';

/** Who a provider says somebody is. */
export interface ExternalClaims {
  readonly provider: ExternalProvider;
  /**
   * The provider's own identifier for the person. It never changes hands, and
   * it is the only thing anybody is ever found by.
   */
  readonly subject: string;
  readonly email: string | null;
  /** The provider checked that the person receives mail at the address. */
  readonly emailVerified: boolean;
  /**
   * The provider *runs* the mailbox, so its word on whose address this is, is
   * the last one. Checked once by somebody else, years ago, is not this — and
   * only this may join a person to an account that already exists here.
   */
  readonly emailAuthoritative: boolean;
  readonly name: string | null;
}

export interface AuthorizationRequest {
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  /** PKCE (S256), for the providers that support it. */
  readonly codeChallenge: string;
}

export interface CallbackGrant {
  readonly code: string;
  readonly redirectUri: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  /**
   * What Apple posts beside the code, the first time a person signs in and
   * never again: their name. It is not signed, so it is used as a name to call
   * them by and for nothing else.
   */
  readonly user: string | null;
}

/** One way of signing in with an account held elsewhere. */
export interface IdentityProviderAdapter {
  readonly id: ExternalProvider;
  /** Where to send the person. */
  authorizeUrl(request: AuthorizationRequest): string;
  /** What the code they came back with says about them, checked. */
  identify(grant: CallbackGrant): Promise<ExternalClaims>;
}

/**
 * The provider's answer cannot be used.
 *
 * `reason` is for the log: which check failed, or the provider's own error
 * code. The person is told to try again, because there is nothing else they
 * could do with it, and because "your token's audience is wrong" is a sentence
 * only an attacker or an operator can use.
 */
export class IdentityRefused extends DomainError {
  constructor(
    readonly provider: ExternalProvider,
    readonly reason: string,
  ) {
    super(
      TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
      'The sign-in could not be completed. Please try again.',
    );
    this.name = 'IdentityRefused';
  }
}

/** A claim that providers send as a boolean or as the word for one. */
export const isTrue = (value: unknown): boolean => value === true || value === 'true';

/**
 * A provider's address, as this platform writes one down, or `null` for what
 * is not one. The same normalisation as the registration form's, so
 * `Trader@Example.com` cannot open a second account beside `trader@example.com`.
 */
export function addressOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  return address.length <= 254 && /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(address) ? address : null;
}

/** A name to greet somebody by, or `null`. Control characters never reach a page or an email. */
export function nameOf(...parts: readonly unknown[]): string | null {
  const name = parts
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .trim();
  return name === '' ? null : name;
}
