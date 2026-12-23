import React, { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  TradingErrorCode,
  isDomainError,
  type ExternalProvider,
  type SignInMethodsResponse,
} from '@tp/shared-types';
import { BottomSheet } from './bottom-sheet';
import { ProviderMark } from './providers';
import { PasswordField, Row, SheetBody } from './rows';
import { Button, Card, Chip } from './ui';
import { PROVIDER_NAMES, leaveFor } from '../lib/external-sign-in';
import { useT } from '../lib/i18n';
import type { Translate } from '../lib/messages';
import { PASSWORD_MIN } from '../lib/password-strength';
import { useSession } from '../lib/session';
import { signInErrorText } from '../lib/sign-in-error';
import { theme } from '../lib/theme';

type Asking =
  | { readonly for: 'password' }
  | { readonly for: 'connect' | 'disconnect'; readonly provider: ExternalProvider };

/**
 * Every way into this account: the password, and the Google, Apple or Facebook
 * accounts that open it.
 *
 * One list, because the question is one: how do I get in, and who else could.
 * What the server will not do is said where it was asked for. The last way in
 * cannot be taken away, and connecting one more wants the password, or somebody
 * who signed in a moment ago.
 */
export function SignInMethods({
  methods,
  onChanged,
}: {
  methods: SignInMethodsResponse;
  onChanged: (next?: SignInMethodsResponse) => void;
}): React.ReactElement {
  const t = useT();
  const router = useRouter();
  const { api } = useSession();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [leaving, setLeaving] = useState<ExternalProvider | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Offered here, or connected while it was: both are ways in to be seen.
  const providers = [
    ...new Set([...methods.available, ...methods.connected.map((one) => one.provider)]),
  ];

  const open = (next: Asking | null) => {
    setPassword('');
    setError(null);
    setAsking(next);
  };

  const connect = (provider: ExternalProvider, withPassword?: string) => {
    setLeaving(provider);
    setError(null);
    leaveFor(api, provider, 'connect', withPassword)
      .then((returned) => {
        setAsking(null);
        if (returned !== null) router.push({ pathname: '/auth/external', params: returned });
      })
      .catch((caught: unknown) => {
        const stale =
          isDomainError(caught) && caught.code === TradingErrorCode.RECENT_SIGN_IN_REQUIRED;
        // Asked for only when it is needed: somebody who signed in a moment ago
        // has just typed it.
        if (stale && methods.passwordSet && withPassword === undefined) {
          open({ for: 'connect', provider });
        } else {
          setAsking({ for: 'connect', provider });
          setError(said(caught, t));
        }
      })
      .finally(() => setLeaving(null));
  };

  const disconnect = (provider: ExternalProvider) => {
    setBusy(true);
    setError(null);
    api
      .delete<SignInMethodsResponse>(`/auth/external/${provider}`, {
        idempotencyKey: `disconnect:${provider}:${Date.now()}`,
      })
      .then((next) => {
        onChanged(next);
        setAsking(null);
      })
      .catch((caught: unknown) => setError(said(caught, t)))
      .finally(() => setBusy(false));
  };

  const name = asking === null || asking.for === 'password' ? '' : PROVIDER_NAMES[asking.provider];

  return (
    <Card title={t('methods.title')}>
      <Row
        icon="lock"
        title={t('methods.password')}
        detail={t(methods.passwordSet ? 'methods.passwordSet' : 'methods.passwordNone')}
        action={
          <Chip
            label={t(methods.passwordSet ? 'methods.change' : 'methods.choose')}
            onPress={() => open({ for: 'password' })}
          />
        }
        last={providers.length === 0}
      />
      {providers.map((provider, index) => {
        const connected = methods.connected.find((one) => one.provider === provider);
        return (
          <Row
            key={provider}
            tone="plain"
            mark={<ProviderMark provider={provider} ink={theme.colors.text} />}
            title={PROVIDER_NAMES[provider]}
            detail={
              connected === undefined
                ? t('methods.notConnected')
                : connected.email === null
                  ? t('methods.connected')
                  : t('methods.connectedAs', { email: connected.email })
            }
            detailTone={connected === undefined ? undefined : 'good'}
            action={
              <Chip
                label={t(connected === undefined ? 'methods.connect' : 'methods.disconnect')}
                accessibilityLabel={`${t(connected === undefined ? 'methods.connect' : 'methods.disconnect')} ${PROVIDER_NAMES[provider]}`}
                onPress={() => {
                  if (leaving !== null) return;
                  if (connected === undefined) connect(provider);
                  else open({ for: 'disconnect', provider });
                }}
              />
            }
            last={index === providers.length - 1}
          />
        );
      })}

      <BottomSheet visible={asking !== null} onClose={() => setAsking(null)}>
        {asking === null ? null : asking.for === 'password' ? (
          <PasswordForm
            set={methods.passwordSet}
            onChosen={() => {
              setAsking(null);
              onChanged();
            }}
          />
        ) : asking.for === 'connect' ? (
          <SheetBody
            title={t('methods.connectTitle', { provider: name })}
            hint={
              methods.passwordSet ? t('methods.confirmPassword', { provider: name }) : undefined
            }
            error={error}
          >
            {methods.passwordSet ? (
              <>
                <PasswordField
                  label={t('methods.password')}
                  value={password}
                  onChange={setPassword}
                  autoFocus
                />
                <Button
                  label={t('methods.connect')}
                  busy={leaving !== null}
                  disabled={password === ''}
                  onPress={() => connect(asking.provider, password)}
                />
              </>
            ) : (
              <Button
                label={t('common.done')}
                variant="secondary"
                onPress={() => setAsking(null)}
              />
            )}
          </SheetBody>
        ) : (
          <SheetBody title={t('methods.disconnectAsk', { provider: name })} error={error}>
            <View style={{ flexDirection: 'row', gap: theme.spacing(1) }}>
              <Button
                label={t('methods.disconnectNo')}
                variant="secondary"
                onPress={() => setAsking(null)}
                style={{ flex: 1 }}
              />
              <Button
                label={t('methods.disconnect')}
                variant="danger"
                busy={busy}
                onPress={() => disconnect(asking.provider)}
                style={{ flex: 1 }}
              />
            </View>
          </SheetBody>
        )}
      </BottomSheet>
    </Card>
  );
}

function PasswordForm({
  set,
  onChosen,
}: {
  set: boolean;
  onChosen: () => void;
}): React.ReactElement {
  const t = useT();
  const { api, signOut } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    setBusy(true);
    setError(null);
    const key = { idempotencyKey: `password:${Date.now()}` };
    (set
      ? // Every session goes with the old password, this one too: leave properly
        // instead of letting the next request find out.
        api
          .post('/auth/password', { currentPassword: current, newPassword: next }, key)
          .then(signOut)
      : api.post('/auth/password/first', { newPassword: next }, key).then(onChosen)
    )
      .catch((caught: unknown) => setError(said(caught, t)))
      .finally(() => setBusy(false));
  };

  return (
    <SheetBody
      title={t(set ? 'methods.changeTitle' : 'methods.chooseTitle')}
      hint={set ? t('methods.changeNote') : undefined}
      error={error}
    >
      {set ? (
        <PasswordField
          label={t('methods.current')}
          value={current}
          onChange={setCurrent}
          autoFocus
        />
      ) : null}
      <PasswordField
        label={t('methods.new')}
        value={next}
        onChange={setNext}
        fresh
        autoFocus={!set}
      />
      <Button
        label={next.length < PASSWORD_MIN ? t('login.passwordRule') : t('methods.save')}
        busy={busy}
        disabled={next.length < PASSWORD_MIN || (set && current === '')}
        onPress={save}
      />
    </SheetBody>
  );
}

/** The server's refusal, in words; and for the one that asks for something, what to do. */
export function said(caught: unknown, t: Translate): string {
  return isDomainError(caught) && caught.code === TradingErrorCode.RECENT_SIGN_IN_REQUIRED
    ? t('methods.signInAgain')
    : signInErrorText(caught, t);
}
