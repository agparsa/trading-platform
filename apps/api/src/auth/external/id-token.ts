import { createPublicKey } from 'node:crypto';
import type { JwtService } from '@nestjs/jwt';
import type { ExternalProvider } from '@tp/shared-types';
import { fieldsOf, type IdentityHttp } from './identity-http';
import { IdentityRefused } from './identity-provider';

/** Providers rotate their keys every few days and publish the next one well ahead. */
const KEEP_MS = 60 * 60_000;
/** A made-up key id must not be a way to make this ask the provider again and again. */
const REASK_AFTER_MS = 60_000;

/** A provider's published signing keys, by key id. */
export class SigningKeys {
  private byId = new Map<string, string>();
  private askedAt = Number.NEGATIVE_INFINITY;
  private asking: Promise<void> | null = null;

  constructor(
    private readonly http: IdentityHttp,
    private readonly url: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** The key with this id as PEM, asking the provider when it is not known. */
  async find(id: string): Promise<string | null> {
    const age = this.now() - this.askedAt;
    const known = this.byId.get(id);
    if (known !== undefined && age < KEEP_MS) return known;
    if (known === undefined && age < REASK_AFTER_MS) return null;
    // One question at a time, however many sign-ins are waiting for it.
    this.asking ??= this.ask().finally(() => {
      this.asking = null;
    });
    await this.asking;
    return this.byId.get(id) ?? null;
  }

  private async ask(): Promise<void> {
    let answer;
    try {
      answer = await this.http.get(this.url);
    } catch {
      // Unreachable for a moment. Keys already held are still the provider's:
      // using one a little past its hour is not a risk, and refusing everybody
      // would be an outage of somebody else's making.
      return;
    }
    const keys = fieldsOf(answer.body)['keys'];
    if (answer.status !== 200 || !Array.isArray(keys)) return;
    const next = new Map<string, string>();
    for (const entry of keys) {
      const jwk = fieldsOf(entry);
      if (jwk['kty'] !== 'RSA' || typeof jwk['kid'] !== 'string') continue;
      try {
        next.set(
          jwk['kid'],
          createPublicKey({ key: jwk as never, format: 'jwk' })
            .export({ type: 'spki', format: 'pem' })
            .toString(),
        );
      } catch {
        // One unreadable key is not a reason to lose the others.
      }
    }
    if (next.size === 0) return;
    this.byId = next;
    this.askedAt = this.now();
  }
}

/**
 * An OpenID Connect ID token, checked, or a refusal that says why in the log.
 *
 * The token came straight from the provider over TLS, and the specification
 * would accept that as proof of where it came from. It is verified in full all
 * the same: the signature against the provider's published key, by RS256 and
 * nothing else; that it was issued by this provider, **for this application**;
 * that it has not expired; and that it carries the nonce this very sign-in
 * began with, so a token obtained for another sign-in cannot be used here.
 */
export async function verifiedClaims(
  jwt: JwtService,
  keys: SigningKeys,
  token: unknown,
  expected: {
    readonly provider: ExternalProvider;
    readonly issuers: readonly [string, ...string[]];
    readonly audience: string;
    readonly nonce: string;
    /** What the provider says when it could not carry a nonce at all; Apple's `nonce_supported`. */
    readonly mayOmitNonce?: (claims: Readonly<Record<string, unknown>>) => boolean;
  },
): Promise<Readonly<Record<string, unknown>> & { readonly sub: string }> {
  const refuse = (reason: string) => new IdentityRefused(expected.provider, reason);
  if (typeof token !== 'string') throw refuse('no id_token in the answer');

  const header = headerOf(token);
  if (header['alg'] !== 'RS256') throw refuse(`id_token signed with ${String(header['alg'])}`);
  if (typeof header['kid'] !== 'string') throw refuse('id_token names no key');
  const publicKey = await keys.find(header['kid']);
  if (publicKey === null) throw refuse('id_token signed with a key the provider does not publish');

  let claims: Readonly<Record<string, unknown>>;
  try {
    claims = await jwt.verifyAsync<Record<string, unknown>>(token, {
      publicKey,
      algorithms: ['RS256'],
      issuer: [...expected.issuers] as [string, ...string[]],
      audience: expected.audience,
      clockTolerance: 60,
    });
  } catch (error) {
    throw refuse(`id_token: ${error instanceof Error ? error.message : 'not valid'}`);
  }

  // The library checks an expiry that is there and says nothing about one that is not.
  if (typeof claims['exp'] !== 'number') throw refuse('id_token never expires');
  if (claims['nonce'] === undefined && expected.mayOmitNonce?.(claims) === true) {
    // The provider says it could not carry one. The state still ties this
    // answer to the browser that asked.
  } else if (claims['nonce'] !== expected.nonce) {
    throw refuse('id_token belongs to another sign-in (nonce)');
  }
  const { sub } = claims;
  if (typeof sub !== 'string' || sub.trim() === '') throw refuse('id_token names nobody');
  return { ...claims, sub };
}

function headerOf(token: string): Readonly<Record<string, unknown>> {
  try {
    const head = token.slice(0, token.indexOf('.'));
    return fieldsOf(JSON.parse(Buffer.from(head, 'base64url').toString('utf8')));
  } catch {
    return {};
  }
}
