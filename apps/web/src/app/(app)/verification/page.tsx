'use client';

import { useRef, useState, type ReactNode } from 'react';
import { cn } from '@tp/ui';
import { DomainError, Feature } from '@tp/shared-types';
import { AppShell } from '@/components/shell/app-shell';
import { NavIcon } from '@/components/shell/nav-icons';
import { Button, EmptyState, Panel } from '@/components/primitives';
import { utcTime } from '@/lib/format';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';
import { useSwitchedOn } from '@/lib/use-switched-on';
import { useKyc, useSubmitKyc, useUploadKycDocument, type KycDocumentRow } from '@/lib/queries';

const KIND_LABELS: Record<string, MessageKey> = {
  PASSPORT: 'kyc.kind.PASSPORT',
  NATIONAL_ID: 'kyc.kind.NATIONAL_ID',
  DRIVING_LICENCE: 'kyc.kind.DRIVING_LICENCE',
  PROOF_OF_ADDRESS: 'kyc.kind.PROOF_OF_ADDRESS',
  SELFIE: 'kyc.kind.SELFIE',
};

/** Any one of these is the identity document. */
const IDENTITY: readonly string[] = ['PASSPORT', 'NATIONAL_ID', 'DRIVING_LICENCE'];

const STATUS_TEXT: Record<string, { label: MessageKey; tone: string; detail: MessageKey }> = {
  NOT_STARTED: {
    label: 'kyc.status.NOT_STARTED',
    tone: 'text-terminal-muted',
    detail: 'kyc.detail.NOT_STARTED',
  },
  PENDING: {
    label: 'kyc.status.PENDING',
    tone: 'text-terminal-warning',
    detail: 'kyc.detail.PENDING',
  },
  UNDER_REVIEW: {
    label: 'kyc.status.UNDER_REVIEW',
    tone: 'text-terminal-warning',
    detail: 'kyc.detail.UNDER_REVIEW',
  },
  VERIFIED: {
    label: 'kyc.status.VERIFIED',
    tone: 'text-terminal-long',
    detail: 'kyc.detail.VERIFIED',
  },
  REJECTED: {
    label: 'kyc.status.REJECTED',
    tone: 'text-terminal-short',
    detail: 'kyc.detail.REJECTED',
  },
  EXPIRED: {
    label: 'kyc.status.EXPIRED',
    tone: 'text-terminal-short',
    detail: 'kyc.detail.EXPIRED',
  },
};

/** A document kind in words, or its code when this page does not know it. */
function kindLabel(kind: string, t: (key: MessageKey) => string): string {
  const key = KIND_LABELS[kind];
  return key === undefined ? kind : t(key);
}

/**
 * Asked for only by a firm that verifies identities. Everybody else has no link
 * to this page, and somebody who kept one is told there is nothing to do.
 */
export default function VerificationPage() {
  const t = useT();
  const { on, known } = useSwitchedOn(Feature.IDENTITY_VERIFICATION);
  if (on) return <Verification />;
  return (
    <AppShell title={t('nav.verification')}>
      <EmptyState>{t(known ? 'kyc.notAsked' : 'common.loading')}</EmptyState>
    </AppShell>
  );
}

/**
 * Identity verification, from the person's side.
 *
 * Nothing here decides anything. The page uploads, shows what is still
 * missing, submits, and then reports what somebody else decided — and it says
 * so in those words, because a screen that implied the platform would verify
 * you on the spot would be describing a process that does not exist here.
 *
 * It is three steps because it is three things in order: the document, the
 * person with it, and somebody looking at both. Proof of address is beside
 * them, not among them: it is wanted only when a reviewer asks.
 *
 * Documents are never shown back. The person has the originals; what they see
 * is that a document of a kind was received, its size, and when.
 */
function Verification() {
  const kyc = useKyc();
  const t = useT();
  const submit = useSubmitKyc();
  const [kind, setKind] = useState('PASSPORT');

  const view = kyc.data;
  const status = view === undefined ? undefined : STATUS_TEXT[view.status];
  const received = (kinds: readonly string[]) =>
    view?.documents.find((row) => row.current && !row.purged && kinds.includes(row.kind));
  const document = received(IDENTITY);
  const selfie = received(['SELFIE']);

  return (
    <AppShell title={t('nav.verification')} description={t('kyc.description')}>
      {kyc.isLoading || view === undefined ? (
        <EmptyState>{t('common.loading')}</EmptyState>
      ) : (
        <div className="space-y-4">
          <Panel>
            <div className="flex items-start gap-4 p-5">
              <span
                aria-hidden
                className={cn(
                  'flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-terminal-raised',
                  status?.tone ?? 'text-terminal-muted',
                )}
              >
                <NavIcon name="verification" active={view.status === 'VERIFIED'} />
              </span>
              <div className="min-w-0">
                <p
                  className={cn('text-lg font-semibold', status?.tone ?? 'text-terminal-text')}
                  data-testid="kyc-status"
                >
                  {status === undefined ? view.status : t(status.label)}
                </p>
                <p className="mt-0.5 text-sm text-terminal-muted">
                  {status === undefined ? null : t(status.detail)}
                </p>
                {view.reason === null ? null : (
                  <p className="mt-3 rounded-lg bg-terminal-raised px-3 py-2 text-sm text-terminal-text">
                    {view.reason}
                  </p>
                )}
                {view.expiresAt === null ? null : (
                  <p className="mt-2 text-caption text-terminal-muted">
                    {t('kyc.validUntil', { time: utcTime(view.expiresAt) })}
                  </p>
                )}
              </div>
            </div>
          </Panel>

          {view.canSubmit ? (
            <ol className="grid gap-4 lg:grid-cols-3">
              <Step number={1} done={document !== undefined} title={t('kyc.step.document')}>
                <p className="text-caption leading-relaxed text-terminal-muted">
                  {t('kyc.step.document.hint')}
                </p>
                <select
                  aria-label={t('kyc.documentType')}
                  className="tp-ctl-md w-full border border-terminal-border bg-terminal-bg text-terminal-text"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                >
                  {IDENTITY.map((one) => (
                    <option key={one} value={one}>
                      {kindLabel(one, t)}
                    </option>
                  ))}
                </select>
                <Drop kind={kind} received={document} />
              </Step>
              <Step number={2} done={selfie !== undefined} title={t('kyc.step.selfie')}>
                <p className="text-caption leading-relaxed text-terminal-muted">
                  {t('kyc.step.selfie.hint')}
                </p>
                <Drop kind="SELFIE" received={selfie} />
              </Step>
              <Step number={3} done={false} title={t('kyc.step.review')}>
                <p className="text-caption leading-relaxed text-terminal-muted">
                  {view.missing.length > 0
                    ? t('kyc.stillNeeded', { missing: view.missing.join(', ') })
                    : t('kyc.readyToSubmit')}
                </p>
                {submit.error === null ? null : (
                  <p className="text-caption text-terminal-short" role="alert">
                    {submit.error instanceof DomainError
                      ? submit.error.message
                      : t('kyc.submitFailed')}
                  </p>
                )}
                <Button
                  variant="primary"
                  className="mt-auto w-full"
                  disabled={view.missing.length > 0 || submit.isPending}
                  onClick={() => submit.mutate()}
                >
                  {submit.isPending ? t('kyc.submitting') : t('kyc.submitForReview')}
                </Button>
              </Step>
            </ol>
          ) : null}

          {view.canSubmit ? (
            <Panel>
              <div className="grid items-center gap-4 p-4 md:grid-cols-2">
                <div>
                  <h2 className="text-sm font-semibold text-terminal-text">
                    {t('kyc.step.address')}
                  </h2>
                  <p className="mt-1 text-caption leading-relaxed text-terminal-muted">
                    {t('kyc.step.address.hint')}
                  </p>
                </div>
                <Drop kind="PROOF_OF_ADDRESS" received={received(['PROOF_OF_ADDRESS'])} />
              </div>
            </Panel>
          ) : null}

          <DocumentList documents={view.documents} />
        </div>
      )}
    </AppShell>
  );
}

function Step({
  number,
  done,
  title,
  children,
}: {
  number: number;
  done: boolean;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-terminal-border bg-terminal-surface p-4">
      <h2 className="flex items-center gap-2.5 text-sm font-semibold text-terminal-text">
        <span
          aria-hidden
          className={cn(
            'numeric flex h-6 w-6 items-center justify-center rounded-full text-caption',
            done
              ? 'bg-terminal-long text-terminal-bg'
              : 'bg-terminal-accent/10 text-terminal-accent',
          )}
        >
          {done ? '✓' : number}
        </span>
        {title}
      </h2>
      {children}
    </li>
  );
}

/** Where a file goes: dropped, or chosen. Says what it received, never shows it. */
function Drop({ kind, received }: { kind: string; received: KycDocumentRow | undefined }) {
  const t = useT();
  const upload = useUploadKycDocument();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const send = (file: File | undefined) => {
    if (file === undefined || upload.isPending) return;
    upload.mutate(
      { kind, file },
      {
        onSettled: () => {
          if (input.current !== null) input.current.value = '';
        },
      },
    );
  };
  return (
    <div className="flex flex-1 flex-col">
      <label
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          send(event.dataTransfer.files[0]);
        }}
        className={cn(
          'flex min-h-28 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-3 py-4 text-center transition-colors focus-within:border-terminal-accent',
          over
            ? 'border-terminal-accent bg-terminal-accent/10'
            : received === undefined
              ? 'border-terminal-muted/50 bg-terminal-raised/60 hover:border-terminal-accent'
              : 'border-terminal-long/50 bg-terminal-long/10',
        )}
      >
        <input
          ref={input}
          type="file"
          className="sr-only"
          aria-label={`${t('kyc.chooseFile')}: ${kindLabel(kind, t)}`}
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(event) => send(event.target.files?.[0])}
          disabled={upload.isPending}
        />
        <span className="max-w-full truncate text-sm font-medium text-terminal-text">
          {upload.isPending
            ? t('kyc.uploading')
            : received === undefined
              ? t('kyc.drop')
              : t('kyc.received', { file: received.filename ?? kindLabel(received.kind, t) })}
        </span>
        <span className="text-caption text-terminal-muted">
          {received === undefined ? t('kyc.dropFormats') : t('kyc.replace')}
        </span>
      </label>
      {upload.error === null ? null : (
        <p className="mt-2 text-caption text-terminal-short" role="alert">
          {upload.error instanceof DomainError ? upload.error.message : t('kyc.uploadFailed')}
        </p>
      )}
    </div>
  );
}

function DocumentList({ documents }: { documents: readonly KycDocumentRow[] }) {
  const t = useT();
  if (documents.length === 0) return null;
  return (
    <Panel title={t('kyc.files')}>
      <table className="w-full text-caption">
        <thead>
          <tr className="text-start text-label text-terminal-muted">
            <th className="px-3 py-2">{t('kyc.col.document')}</th>
            <th className="px-3 py-2">{t('kyc.col.file')}</th>
            <th className="px-3 py-2 text-end">{t('kyc.col.size')}</th>
            <th className="px-3 py-2">{t('kyc.col.received')}</th>
            <th className="px-3 py-2">{t('kyc.col.counts')}</th>
          </tr>
        </thead>
        <tbody>
          {documents.map((row) => (
            <tr key={row.id} className="border-t border-terminal-border/60">
              <td className="px-3 py-1.5 text-terminal-text">{kindLabel(row.kind, t)}</td>
              <td className="px-3 py-1.5 text-terminal-muted">{row.filename ?? '—'}</td>
              <td className="numeric px-3 py-1.5 text-end text-terminal-muted">
                {(row.sizeBytes / 1024).toFixed(0)} KB
              </td>
              <td className="numeric px-3 py-1.5 text-terminal-muted">{utcTime(row.uploadedAt)}</td>
              <td className="px-3 py-1.5 text-terminal-muted">
                {row.purged
                  ? t('kyc.counts.purged')
                  : row.current
                    ? t('kyc.counts.yes')
                    : t('kyc.counts.earlier')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
