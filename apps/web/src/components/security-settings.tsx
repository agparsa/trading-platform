'use client';

import { NavIcon } from './shell/nav-icons';
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { DomainError } from '@tp/shared-types';
import { useSession } from '@/lib/session';
import { Button, Field, inputClass } from './primitives';
import { useSignInMethods } from '@/lib/queries';
import { useT } from '@/lib/use-locale';

interface TwoFactorStatus {
  enabled: boolean;
  enabledAt: string | null;
  pending: boolean;
  recoveryCodesRemaining: number;
}

interface EnrolmentOffer {
  secret: string;
  otpauthUri: string;
}

interface SessionSummary {
  id: string;
  device: string;
  ipAddress: string | null;
  signedInAt: string;
  lastSeenAt: string;
  current: boolean;
}

/**
 * Turning two-factor authentication on and off.
 *
 * The shape of this panel follows the shape of the server's rules rather than
 * the other way round. Enrolment is two steps because the server will not switch
 * anything on until a code has been produced, and the recovery codes appear once
 * because that is the only time the server can show them. A screen that made
 * either look optional would be lying about what happens next.
 */
export function SecuritySettings({
  presentation = 'popover',
}: {
  /** `page` drops the trigger button and renders the panel inline. */
  presentation?: 'popover' | 'page';
} = {}) {
  const { api } = useSession();
  const t = useT();
  const [open, setOpen] = useState(presentation === 'page');
  /**
   * Somebody who came through Google, Apple or Facebook may have no password to
   * be asked for; the server then wants a recent sign-in instead. Until it is
   * known, the field is shown: that is what almost everybody needs.
   */
  const passwordSet = useSignInMethods().data?.passwordSet ?? true;
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [offer, setOffer] = useState<EnrolmentOffer | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setStatus(await api.get<TwoFactorStatus>('/auth/2fa').catch(() => null));
    setSessions(await api.get<SessionSummary[]>('/auth/sessions').catch(() => null));
  }, [api]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  // The QR is drawn from the URI the server produced. Building it here from the
  // parts would be a second definition of the enrolment, and the two would
  // eventually disagree.
  useEffect(() => {
    if (offer === null) {
      setQr(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(offer.otpauthUri, { margin: 1, width: 176 })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        // A missing QR is a nuisance, not a failure: the secret below it is
        // enough to finish enrolling by hand.
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [offer]);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof DomainError ? caught.message : t('sec.failed'));
    } finally {
      setBusy(false);
    }
  };

  const begin = () =>
    run(async () => {
      setOffer(
        await api.post<EnrolmentOffer>(
          '/auth/2fa/enrol',
          {},
          { idempotencyKey: crypto.randomUUID() },
        ),
      );
      setCode('');
    });

  const activate = () =>
    run(async () => {
      const result = await api.post<{ recoveryCodes: string[] }>(
        '/auth/2fa/activate',
        { code: code.trim() },
        { idempotencyKey: crypto.randomUUID() },
      );
      setRecoveryCodes(result.recoveryCodes);
      setOffer(null);
      setCode('');
      await refresh();
    });

  const endSession = (id: string) =>
    run(async () => {
      await api.delete(`/auth/sessions/${id}`, { idempotencyKey: crypto.randomUUID() });
      await refresh();
    });

  const disable = () =>
    run(async () => {
      await api.post(
        '/auth/2fa/disable',
        { ...(passwordSet ? { password } : {}), code: code.trim() },
        { idempotencyKey: crypto.randomUUID() },
      );
      setPassword('');
      setCode('');
      await refresh();
    });

  const on = status?.enabled === true;

  /**
   * The panel itself, without the popover around it.
   *
   * Split out so `/security` can render it full width while the terminal keeps
   * the button it has always had. Two copies of a two-factor enrolment flow
   * would be two places to get the "shown once" rule wrong.
   */
  const body = (
    <>
      <p className="mb-2 text-sm font-semibold text-terminal-text">{t('sec.twoFactor')}</p>

      {status === null ? (
        <p className="text-caption text-terminal-muted">{t('common.loading')}</p>
      ) : recoveryCodes !== null ? (
        <div>
          <p className="text-caption text-terminal-text">{t('sec.recoveryShown')}</p>
          <ul className="my-3 grid grid-cols-2 gap-1 rounded border border-terminal-border bg-terminal-bg p-2 font-mono text-caption text-terminal-text">
            {recoveryCodes.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
          <Button variant="neutral" className="w-full" onClick={() => setRecoveryCodes(null)}>
            {t('sec.saved')}
          </Button>
        </div>
      ) : offer !== null ? (
        <div className="space-y-2">
          <p className="text-caption text-terminal-muted">{t('sec.scan')}</p>
          {qr === null ? null : (
            // A plain <img>, not next/image: the source is a data URL
            // generated in the browser, so there is nothing for an image
            // optimiser to fetch or cache.
            <img
              src={qr}
              alt={t('sec.qrAlt')}
              className="mx-auto rounded bg-white p-1"
              width={176}
              height={176}
            />
          )}
          <p className="break-all rounded border border-terminal-border bg-terminal-bg p-2 font-mono text-label text-terminal-text">
            {offer.secret}
          </p>
          <Field label={t('sec.code')}>
            <input
              className={inputClass}
              value={code}
              inputMode="numeric"
              autoComplete="one-time-code"
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <Button
            variant="neutral"
            className="w-full"
            disabled={busy}
            onClick={() => void activate()}
          >
            {busy ? t('sec.checking') : t('sec.turnOn')}
          </Button>
          <button
            type="button"
            className="w-full text-center text-label text-terminal-muted hover:text-terminal-text"
            onClick={() => setOffer(null)}
          >
            {t('wallet.cancel')}
          </button>
        </div>
      ) : on ? (
        <div className="space-y-2">
          <p className="text-caption text-terminal-text">
            {t('sec.onSince', { date: new Date(status.enabledAt ?? '').toLocaleDateString() })}
          </p>
          <p className="text-label text-terminal-muted">
            {t(status.recoveryCodesRemaining === 1 ? 'sec.codesLeftOne' : 'sec.codesLeft', {
              count: status.recoveryCodesRemaining,
            })}
          </p>
          {passwordSet ? (
            <Field label={t('login.password')}>
              <input
                className={inputClass}
                type="password"
                value={password}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          ) : null}
          <Field label={t('sec.code')}>
            <input
              className={inputClass}
              value={code}
              autoComplete="one-time-code"
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <Button
            variant="danger"
            className="w-full"
            disabled={busy || (passwordSet && password.length === 0) || code.length === 0}
            onClick={() => void disable()}
          >
            {busy ? t('login.working') : t('sec.turnOff')}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-caption text-terminal-muted">{t('sec.why')}</p>
          {status.pending ? (
            <p className="text-label text-terminal-warning">{t('sec.pending')}</p>
          ) : null}
          <Button variant="neutral" className="w-full" disabled={busy} onClick={() => void begin()}>
            {busy ? t('login.working') : t('sec.setUp')}
          </Button>
        </div>
      )}

      {error === null ? null : <p className="mt-2 text-caption text-terminal-short">{error}</p>}

      <p className="mb-2 mt-4 border-t border-terminal-border pt-3 text-sm font-semibold text-terminal-text">
        {t('sec.sessions')}
      </p>
      {sessions === null ? (
        <p className="text-caption text-terminal-muted">{t('common.loading')}</p>
      ) : (
        <ul className="space-y-1.5">
          {sessions.map((session) => (
            <li key={session.id} className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-caption text-terminal-text">
                  {session.device}
                  {session.current ? (
                    <span className="ms-1 text-terminal-muted">· {t('sec.thisDevice')}</span>
                  ) : null}
                </p>
                <p className="truncate text-label text-terminal-muted">
                  {session.ipAddress ?? t('sec.addressUnknown')} ·{' '}
                  {t('sec.since', { time: new Date(session.signedInAt).toLocaleString() })}
                </p>
              </div>
              {session.current ? null : (
                <button
                  type="button"
                  className="shrink-0 text-label text-terminal-muted transition-colors hover:text-terminal-short"
                  disabled={busy}
                  onClick={() => void endSession(session.id)}
                >
                  {t('sec.end')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-label leading-relaxed text-terminal-muted">
        {t('sec.unknownDevice')}
      </p>
    </>
  );

  if (presentation === 'page') return body;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="tp-ctl-md font-medium text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
        title={t('sec.popoverTitle')}
        aria-expanded={open}
      >
        <NavIcon name="verification" className="h-4 w-4" />
        <span className="hidden 2xl:inline">{t('sec.popoverTitle')}</span>
      </button>

      {!open ? null : (
        <div className="tp-menu-in tp-float absolute end-0 top-full z-30 mt-2 w-80 rounded-xl border border-terminal-border bg-terminal-surface p-3">
          {body}
        </div>
      )}
    </div>
  );
}
