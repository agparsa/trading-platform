'use client';

import { AppShell } from '@/components/shell/app-shell';
import { useT } from '@/lib/use-locale';
import { Panel } from '@/components/primitives';
import { SecuritySettings } from '@/components/security-settings';
import { SignInMethodsPanel } from '@/components/sign-in-methods-panel';
import { ApiKeysPanel } from '@/components/api-keys-panel';
import { SecurityEventsPanel } from '@/components/security-events-panel';
import { AddressesPanel } from '@/components/addresses-panel';

/**
 * How you sign in, two-factor authentication, where this login is signed in,
 * and the keys that act as you without signing in.
 *
 * The terminal keeps the first panel behind a button in its header, because
 * ending a session you do not recognise is something you do the moment you
 * notice it, not after navigating away from your positions. This is the same
 * component; the difference is that here it has room, and an address. API
 * keys live beside it because they are the same question — what can act as
 * me right now — asked about scripts rather than browsers.
 */
export default function SecurityPage() {
  const t = useT();
  return (
    <AppShell title={t('nav.security')} description={t('security.description')}>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Panel className="p-5">
            <SignInMethodsPanel />
          </Panel>
          <Panel className="p-5">
            <SecuritySettings presentation="page" />
          </Panel>
          <Panel className="p-5">
            <AddressesPanel />
          </Panel>
        </div>
        <div className="space-y-4">
          <Panel className="p-5">
            <ApiKeysPanel />
          </Panel>
          <Panel className="p-5">
            <SecurityEventsPanel />
          </Panel>
        </div>
      </div>
    </AppShell>
  );
}
