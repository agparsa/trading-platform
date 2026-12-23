'use client';

import { useState } from 'react';
import { DomainError, TradingErrorCode, type ExternalProvider } from '@tp/shared-types';
import { useExplain } from '@/lib/error-words';
import { leaveFor } from '@/lib/external-sign-in';
import { PASSWORD_MIN } from '@/lib/password';
import {
  useChangePassword,
  useChooseFirstPassword,
  useDisconnectProvider,
  useSignInMethods,
} from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useT } from '@/lib/use-locale';
import { Button, Field, wordInputClass } from './primitives';
import { PROVIDER_NAMES, ProviderMark } from './provider-buttons';

/**
 * Every way into this account: the password, and the Google, Apple or Facebook
 * accounts that open it.
 *
 * One list, because the question is one — how do I get in, and who else could.
 * What the server will not do is said where it was asked for: the last way in
 * cannot be removed, and connecting one more wants the password, or somebody
 * who signed in a moment ago.
 */
export function SignInMethodsPanel() {
  const t = useT();
  const methods = useSignInMethods();

  return (
    <div className="space-y-3" data-testid="sign-in-methods">
      <div>
        <p className="text-sm font-semibold text-terminal-text">{t('methods.title')}</p>
        <p className="mt-1 text-caption leading-relaxed text-terminal-muted">{t('methods.lead')}</p>
      </div>
      {methods.isPending ? (
        <p className="text-caption text-terminal-muted">{t('common.loading')}</p>
      ) : methods.isError ? (
        <p className="text-caption text-terminal-short">{t('methods.error')}</p>
      ) : (
        <ul className="divide-y divide-terminal-border">
          <PasswordRow set={methods.data.passwordSet} />
          {/* Offered here, or connected while it was: both are ways in to be seen. */}
          {[
            ...new Set([
              ...methods.data.available,
              ...methods.data.connected.map((one) => one.provider),
            ]),
          ].map((provider) => {
            const connected = methods.data.connected.find((one) => one.provider === provider);
            return (
              <ProviderRow
                key={provider}
                provider={provider}
                connected={connected !== undefined}
                email={connected?.email ?? null}
                passwordSet={methods.data.passwordSet}
              />
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Row({
  mark,
  title,
  detail,
  action,
  children,
}: {
  mark: React.ReactNode;
  title: string;
  detail: string;
  action: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-terminal-border bg-terminal-bg text-terminal-text">
          {mark}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-terminal-text">{title}</span>
          <span className="block truncate text-caption text-terminal-muted">{detail}</span>
        </span>
        {action}
      </div>
      {children}
    </li>
  );
}

const refusal = (text: string) => (
  <p className="text-caption leading-relaxed text-terminal-short" role="alert">
    {text}
  </p>
);

function PasswordRow({ set }: { set: boolean }) {
  const t = useT();
  const explain = useExplain();
  const { signOut } = useSession();
  const change = useChangePassword();
  const choose = useChooseFirstPassword();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = change.isPending || choose.isPending;

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (next.length < PASSWORD_MIN) {
      setError(t('login.passwordShort', { min: String(PASSWORD_MIN) }));
      return;
    }
    setError(null);
    (set
      ? // Every session went with the old password, this one too: say goodbye
        // properly instead of letting the next request find out.
        change.mutateAsync({ currentPassword: current, newPassword: next }).then(signOut)
      : choose.mutateAsync(next).then(() => {
          setOpen(false);
          setNext('');
        })
    ).catch((caught: unknown) => setError(said(caught, explain, t)));
  };

  return (
    <Row
      mark={
        <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" aria-hidden>
          <rect x="4" y="9" width="12" height="8" rx="1.5" strokeWidth="1.5" />
          <path d="M6.75 9V6.5a3.25 3.25 0 0 1 6.5 0V9" strokeWidth="1.5" />
        </svg>
      }
      title={t('methods.password')}
      detail={t(set ? 'methods.passwordSet' : 'methods.passwordNone')}
      action={
        <Button
          variant="neutral"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            setError(null);
          }}
        >
          {t(open ? 'wallet.cancel' : set ? 'methods.change' : 'methods.choose')}
        </Button>
      }
    >
      {open ? (
        <form onSubmit={save} className="mt-3 space-y-2">
          {set ? (
            <Field label={t('methods.current')}>
              <input
                className={wordInputClass}
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
                autoFocus
                required
              />
            </Field>
          ) : null}
          <Field label={t('methods.new')}>
            <input
              className={wordInputClass}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(event) => setNext(event.target.value)}
              autoFocus={!set}
              required
            />
          </Field>
          <p className="text-label text-terminal-muted">
            {t('login.passwordRule', { min: String(PASSWORD_MIN) })}
            {set ? ` ${t('methods.changeNote')}` : ''}
          </p>
          {error === null ? null : refusal(error)}
          <Button type="submit" variant="primary" disabled={busy} className="w-full">
            {busy ? t('login.working') : t('methods.save')}
          </Button>
        </form>
      ) : choose.isSuccess ? (
        <p className="mt-2 text-caption text-terminal-long" role="status">
          {t('methods.chosen')}
        </p>
      ) : null}
    </Row>
  );
}

function ProviderRow({
  provider,
  connected,
  email,
  passwordSet,
}: {
  provider: ExternalProvider;
  connected: boolean;
  email: string | null;
  passwordSet: boolean;
}) {
  const t = useT();
  const explain = useExplain();
  const { api } = useSession();
  const disconnect = useDisconnectProvider();
  const name = PROVIDER_NAMES[provider];
  const [asking, setAsking] = useState<'password' | 'disconnect' | null>(null);
  const [password, setPassword] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = (withPassword?: string) => {
    setLeaving(true);
    setError(null);
    // On success the browser is on its way to the provider and this page is over.
    leaveFor(api, provider, 'connect', withPassword).catch((caught: unknown) => {
      setLeaving(false);
      const stale =
        caught instanceof DomainError && caught.code === TradingErrorCode.RECENT_SIGN_IN_REQUIRED;
      if (stale && passwordSet && withPassword === undefined) setAsking('password');
      else setError(said(caught, explain, t));
    });
  };

  return (
    <Row
      mark={<ProviderMark provider={provider} />}
      title={name}
      detail={
        connected
          ? email === null
            ? t('methods.connected')
            : t('methods.connectedAs', { email })
          : t('methods.notConnected')
      }
      action={
        connected ? (
          <Button
            variant="neutral"
            disabled={disconnect.isPending || asking === 'disconnect'}
            onClick={() => {
              setError(null);
              setAsking('disconnect');
            }}
          >
            {t('methods.disconnect')}
          </Button>
        ) : (
          <Button variant="neutral" disabled={leaving} onClick={() => connect()}>
            {leaving && asking === null ? t('login.working') : t('methods.connect')}
          </Button>
        )
      }
    >
      {asking === 'disconnect' && connected ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-caption text-terminal-text">
            {t('methods.disconnectAsk', { provider: name })}
          </p>
          <Button variant="neutral" onClick={() => setAsking(null)}>
            {t('methods.disconnectNo')}
          </Button>
          <Button
            variant="danger"
            disabled={disconnect.isPending}
            onClick={() =>
              disconnect
                .mutateAsync(provider)
                .catch((caught: unknown) => setError(said(caught, explain, t)))
                .finally(() => setAsking(null))
            }
          >
            {t('methods.disconnect')}
          </Button>
        </div>
      ) : null}
      {asking === 'password' && !connected ? (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            connect(password);
          }}
        >
          <Field label={t('methods.confirmPassword', { provider: name })}>
            <input
              className={wordInputClass}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoFocus
              required
            />
          </Field>
          <Button type="submit" variant="primary" disabled={leaving} className="w-full">
            {leaving ? t('login.working') : t('methods.connect')}
          </Button>
        </form>
      ) : null}
      {error === null ? null : <div className="mt-2">{refusal(error)}</div>}
    </Row>
  );
}

/** The server's refusal, in words; and for the one that asks for something, what to do. */
function said(
  caught: unknown,
  explain: ReturnType<typeof useExplain>,
  t: ReturnType<typeof useT>,
): string {
  if (!(caught instanceof DomainError)) return t('login.unreachable');
  return caught.code === TradingErrorCode.RECENT_SIGN_IN_REQUIRED
    ? t('methods.signInAgain')
    : explain(caught, '');
}
