'use client';

import { Feature } from '@tp/shared-types';
import { KycPanel } from '@/components/admin/kyc-panel';
import { EmptyState } from '@/components/primitives';
import { useSwitchedOn } from '@/lib/use-switched-on';

/** The review desk, for a firm that verifies identities; an old link says why it is empty. */
export default function Page() {
  const { on, known } = useSwitchedOn(Feature.IDENTITY_VERIFICATION);
  if (on) return <KycPanel />;
  return (
    <EmptyState>
      {known
        ? 'Identity verification is switched off for this firm. It can be switched on under Features.'
        : 'Loading…'}
    </EmptyState>
  );
}
