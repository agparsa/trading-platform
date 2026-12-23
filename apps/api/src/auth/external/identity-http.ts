import { Injectable } from '@nestjs/common';

/** Long enough for a slow link to a provider, short enough that somebody is still waiting. */
const TIMEOUT_MS = 8_000;
/** Far above any answer a provider gives, and far below what would hurt to hold. */
const MAX_BYTES = 256 * 1024;

export interface IdentityAnswer {
  readonly status: number;
  /** The answer as JSON, or `null` when it was not JSON. */
  readonly body: unknown;
}

/**
 * The one door to the identity providers.
 *
 * A class rather than a bare `fetch`, so the tests stand a provider up in
 * memory and no test ever talks to a real one. The addresses are constants in
 * the adapters — nothing a request carries decides where this connects — and a
 * redirect is refused, because none of these endpoints sends one.
 *
 * It never logs, and its errors carry no address: Facebook's calls take the
 * secret and the token in the query string.
 */
@Injectable()
export class IdentityHttp {
  async get(url: string): Promise<IdentityAnswer> {
    return send(url, { method: 'GET' });
  }

  async postForm(url: string, form: Readonly<Record<string, string>>): Promise<IdentityAnswer> {
    return send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
  }
}

async function send(url: string, init: RequestInit): Promise<IdentityAnswer> {
  const response = await fetch(url, {
    ...init,
    headers: { accept: 'application/json', ...init.headers },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (text.length > MAX_BYTES) return { status: response.status, body: null };
  try {
    return { status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return { status: response.status, body: null };
  }
}

/** An answer's fields, for reading one at a time; anything else reads as having none. */
export function fieldsOf(body: unknown): Readonly<Record<string, unknown>> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

/**
 * The provider's own words for a refusal, for the log: `invalid_client`,
 * `redirect_uri_mismatch`. What an operator who mistyped a key needs to see.
 */
export function refusalOf(answer: IdentityAnswer): string {
  const fields = fieldsOf(answer.body);
  const nested = fieldsOf(fields['error']);
  const code = typeof fields['error'] === 'string' ? fields['error'] : nested['message'];
  const description = fields['error_description'];
  return [
    `HTTP ${answer.status}`,
    typeof code === 'string' ? code : null,
    typeof description === 'string' ? description : null,
  ]
    .filter((part): part is string => part !== null)
    .join(': ')
    .slice(0, 300);
}
