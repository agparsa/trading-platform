'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  TradingErrorCode,
  DomainError,
  type ExternalNeed,
  type SignInMethodsResponse,
} from '@tp/shared-types';
import { ActionButton, AuthFrame, FloatField, authButtonClass } from '@/components/auth-card';
import { PROVIDER_NAMES, ProviderMark } from '@/components/provider-buttons';
import { useExplain } from '@/lib/error-words';
import { returnedWith, takeTrip, type PendingTrip } from '@/lib/external-sign-in';
import type { MessageKey } from '@/lib/messages';
import { queryKeys } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useT } from '@/lib/use-locale';

/** What came back, taken from the address and the tab exactly once. */
interface Arrival {
  readonly trip: PendingTrip | null;
  readonly ticket: string | null;
  readonly problem: 'failed' | 'expired' | 'elsewhere' | null;
  readonly cancelled: boolean;
}

type Step =
  | { readonly at: 'working' }
  /** Signed in; waiting for the session to be the page's before leaving it. */
  | { readonly at: 'in' }
  | { readonly at: 'needs'; readonly needs: ExternalNeed }
  | { readonly at: 'code'; readonly challengeToken: string }
  | { readonly at: 'stopped'; readonly message: string; readonly exists: boolean };

const PROBLEM: Readonly<Record<NonNullable<Arrival['problem']>, MessageKey>> = {
  failed: 'external.failed',
  expired: 'external.expired',
  elsewhere: 'external.elsewhere',
};

function arrive(): Arrival {
  const returned = returnedWith(window.location.hash);
  // Out of the address bar and the history before anything else happens.
  window.history.replaceState(null, '', window.location.pathname);
  const trip = takeTrip();
  if (returned?.kind === 'error') {
    const cancelled = returned.reason === 'cancelled';
    return {
      trip,
      ticket: null,
      cancelled,
      problem: returned.reason === 'cancelled' ? null : returned.reason,
    };
  }
  if (returned === null || trip === null) {
    // Opened by hand, reloaded, or finished in another browser than the one
    // that began it — which is what keeps somebody else's link from working.
    return { trip, ticket: null, cancelled: false, problem: 'elsewhere' };
  }
  return { trip, ticket: returned.ticket, cancelled: false, problem: null };
}

/**
 * Where Google, Apple and Facebook leave people, on the way in.
 *
 * Usually seen for half a second. It stays only when there is something the
 * provider could not say: an address for the account, an invitation, or the
 * second factor, which a provider's word does not replace.
 */
export default function ExternalSignInPage() {
  const t = useT();
  const router = useRouter();
  const explain = useExplain();
  const client = useQueryClient();
  const { api, ready, user, completeExternal, completeTwoFactor } = useSession();

  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [step, setStep] = useState<Step>({ at: 'working' });
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Kept through the steps, in case both are asked for. */
  const given = useRef<{ email?: string; inviteCode?: string }>({});

  // Once, whatever React does with effects: the address and the tab hold it once.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    setArrival(arrive());
  }, []);

  const provider = arrival?.trip?.provider;
  const name = provider === undefined ? '' : PROVIDER_NAMES[provider];

  const stop = useCallback(
    (caught: unknown) => {
      const exists =
        caught instanceof DomainError && caught.code === TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS;
      setStep({
        at: 'stopped',
        exists,
        message: caught instanceof DomainError ? explain(caught, '') : t('login.unreachable'),
      });
    },
    [explain, t],
  );

  const collect = useCallback(
    async (from: Arrival) => {
      if (from.ticket === null || from.trip === null) return;
      const key = { ticket: from.ticket, verifier: from.trip.verifier };
      if (from.trip.purpose === 'connect') {
        const methods = await api.post<SignInMethodsResponse>('/auth/external/connect', key, {
          idempotencyKey: crypto.randomUUID(),
        });
        client.setQueryData(queryKeys.signInMethods, methods);
        router.replace('/security');
        return;
      }
      const result = await completeExternal({ ...key, ...given.current });
      setTyped('');
      setStep(
        result.kind === 'needs'
          ? { at: 'needs', needs: result.needs }
          : result.kind === 'twoFactorRequired'
            ? { at: 'code', challengeToken: result.challengeToken }
            : { at: 'in' },
      );
    },
    [api, client, completeExternal, router],
  );

  // After the session this browser may already have has been looked for: two
  // answers racing to set one cookie would leave whichever came second.
  const begun = useRef(false);
  useEffect(() => {
    if (arrival === null || !ready || begun.current) return;
    begun.current = true;
    if (arrival.cancelled) {
      // They changed their mind; that is not an error to be shown.
      router.replace(arrival.trip?.purpose === 'connect' ? '/security' : '/login');
      return;
    }
    if (arrival.problem !== null) {
      setStep({ at: 'stopped', exists: false, message: t(PROBLEM[arrival.problem]) });
      return;
    }
    collect(arrival).catch(stop);
  }, [arrival, ready, collect, stop, router, t]);

  // Leaving waits for the session itself, as the sign-in page's does and for the
  // same reason: a gate that still reads "nobody" would send them back here.
  useEffect(() => {
    if (step.at === 'in' && user !== null) router.replace('/');
  }, [step.at, user, router]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || arrival === null) return;
    // What is asked for is named as the request names it.
    if (step.at === 'needs') given.current = { ...given.current, [step.needs]: typed.trim() };
    setBusy(true);
    setError(null);
    (step.at === 'code'
      ? completeTwoFactor(step.challengeToken, typed).then(() => setStep({ at: 'in' }))
      : collect(arrival)
    )
      .catch((caught: unknown) => {
        // A mistyped code or invitation is typed again here. Anything else has
        // used the ticket up, and there is nothing left to try again with.
        const again =
          caught instanceof DomainError &&
          (step.at === 'code' || caught.code === TradingErrorCode.VALIDATION_FAILED);
        if (again) setError(explain(caught, ''));
        else stop(caught);
      })
      .finally(() => setBusy(false));
  };

  const connecting = arrival?.trip?.purpose === 'connect';
  const lead =
    step.at === 'stopped'
      ? t('external.stopped')
      : step.at === 'code'
        ? t('login.lead.code')
        : step.at === 'needs'
          ? t('external.almost')
          : name === ''
            ? t('login.working')
            : t(connecting ? 'external.connecting' : 'external.signingIn', { provider: name });

  return (
    <AuthFrame lead={lead}>
      {provider === undefined ? null : (
        <span
          className={`tp-provider mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl ${
            step.at === 'working' || step.at === 'in' ? 'animate-pulse' : ''
          }`}
        >
          <ProviderMark provider={provider} className="h-6 w-6" />
        </span>
      )}

      {step.at === 'working' || step.at === 'in' ? (
        <p className="text-sm leading-relaxed text-terminal-muted" role="status">
          {t('external.moment')}
        </p>
      ) : null}

      {step.at === 'stopped' ? (
        <div className="space-y-4">
          <p
            className="rounded-lg bg-terminal-short/10 px-3 py-2 text-sm leading-relaxed text-terminal-short"
            role="alert"
          >
            {step.message}
          </p>
          <Link href={connecting ? '/security' : '/login'} className={authButtonClass}>
            {t(
              connecting
                ? 'external.toSecurity'
                : step.exists
                  ? 'login.toSignIn'
                  : 'external.again',
            )}
          </Link>
        </div>
      ) : null}

      {step.at === 'code' || step.at === 'needs' ? (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-sm leading-relaxed text-terminal-muted">
            {step.at === 'code'
              ? t('login.codeHint')
              : t(step.needs === 'email' ? 'external.needEmail' : 'external.needInvite', {
                  provider: name,
                })}
          </p>
          <FloatField
            key={step.at === 'code' ? 'code' : step.needs}
            label={t(
              step.at === 'code'
                ? 'login.code'
                : step.needs === 'email'
                  ? 'login.email'
                  : 'login.inviteCode',
            )}
            type={step.at === 'needs' && step.needs === 'email' ? 'email' : 'text'}
            autoComplete={
              step.at === 'code' ? 'one-time-code' : step.needs === 'email' ? 'email' : 'off'
            }
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoFocus
            required
          />
          {error === null ? null : (
            <p
              key={error}
              className="tp-shake rounded-lg bg-terminal-short/10 px-3 py-2 text-caption text-terminal-short"
              role="alert"
            >
              {error}
            </p>
          )}
          <ActionButton busy={busy}>
            {busy ? t('login.working') : t(step.at === 'code' ? 'login.verify' : 'external.finish')}
          </ActionButton>
          <Link
            href="/login"
            className="block w-full text-center text-caption font-semibold text-terminal-accent hover:opacity-80"
          >
            {t('login.startAgain')}
          </Link>
        </form>
      ) : null}
    </AuthFrame>
  );
}
