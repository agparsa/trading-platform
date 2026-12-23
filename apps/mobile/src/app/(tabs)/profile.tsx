import React, { useCallback, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AuthField } from '../../components/auth';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { Person } from '../../components/person';
import { Row, SheetBody } from '../../components/rows';
import { Stage } from '../../components/stage';
import { Button, Card, Chip, ErrorNote, Figure, Screen, SkeletonRows } from '../../components/ui';
import { useBranding } from '../../lib/branding';
import { shortDay, shortMoment } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { refusalText } from '../../lib/messages';
import { useSession } from '../../lib/session';
import { usePull, useRead } from '../../lib/use-read';

interface Profile {
  id: string;
  email: string;
  displayName: string;
  role: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

/**
 * Who you are here: your name, your address and whether it is confirmed, and
 * whom to write to. Who can get into the account is its own screen.
 */
export default function ProfileScreen(): React.ReactElement {
  const t = useT();
  const router = useRouter();
  const { api, signOut } = useSession();
  const branding = useBranding(api);
  const dockSpace = useDockSpace();
  const read = useRead<Profile>(useCallback(() => api.get<Profile>('/users/me'), [api]));
  const pull = usePull(read.reload);
  const [resend, setResend] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const me = read.data;

  const sendLink = () => {
    setResend('busy');
    setError(null);
    api
      .post(
        '/auth/verify-email/resend',
        {},
        { idempotencyKey: `resend-verification:${Date.now()}` },
      )
      .then(() => setResend('sent'))
      .catch((caught: unknown) => {
        setResend('idle');
        setError(refusalText(caught, 'common.retry', t));
      });
  };

  return (
    <View style={{ flex: 1 }}>
      <Stage title={t('screen.profile')} back right={null}>
        <Person name={me?.displayName} line={me?.email} />
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: dockSpace }}
          showsVerticalScrollIndicator={false}
          refreshControl={pull}
        >
          {error === null ? null : <ErrorNote message={error} />}
          {read.failed === null ? null : <ErrorNote message={t('profile.loadFailed')} />}
          {me === null ? (
            read.failed === null ? (
              <SkeletonRows label={t('common.loading')} />
            ) : null
          ) : (
            <>
              <Card title={t('profile.you')}>
                <Row
                  icon="user"
                  title={me.displayName}
                  detail={t('profile.name')}
                  action={<Chip label={t('profile.edit')} onPress={() => setEditing(true)} />}
                />
                <Row
                  icon="mail"
                  tone={me.emailVerified ? 'good' : 'caution'}
                  title={me.email}
                  detail={
                    resend === 'sent'
                      ? t('profile.resent')
                      : t(me.emailVerified ? 'profile.checkEmail' : 'profile.emailPending')
                  }
                  detailTone={me.emailVerified || resend === 'sent' ? 'good' : 'caution'}
                  last
                />
                {me.emailVerified || resend === 'sent' ? null : (
                  <Button
                    label={t('profile.resend')}
                    variant="secondary"
                    size="sm"
                    busy={resend === 'busy'}
                    onPress={sendLink}
                  />
                )}
              </Card>

              <Card title={t('account.details')}>
                <Figure label={t('profile.role')} value={roleWords(me.role)} text />
                <Figure
                  label={t('profile.lastSignIn')}
                  value={me.lastLoginAt === null ? '—' : shortMoment(me.lastLoginAt)}
                  text
                />
                <Figure
                  label={t('profile.memberSinceLabel')}
                  value={shortDay(me.createdAt)}
                  text
                  last
                />
              </Card>

              <Card>
                <Row
                  icon="shield"
                  title={t('screen.security')}
                  detail={t('security.about')}
                  onPress={() => router.push('/(tabs)/security')}
                  first
                  last={!branding?.supportEmail}
                />
                {branding?.supportEmail ? (
                  <Row
                    icon="mail"
                    title={t('profile.help')}
                    detail={branding.supportEmail}
                    onPress={() => {
                      void Linking.openURL(`mailto:${branding.supportEmail}`).catch(
                        () => undefined,
                      );
                    }}
                    last
                  />
                ) : null}
              </Card>

              <Button label={t('common.signOut')} variant="danger" onPress={() => void signOut()} />
            </>
          )}
        </ScrollView>
      </Screen>
      <BottomSheet visible={editing} onClose={() => setEditing(false)}>
        {me === null ? null : (
          <NameForm
            name={me.displayName}
            onSaved={(next) => {
              read.put(next);
              setEditing(false);
            }}
          />
        )}
      </BottomSheet>
    </View>
  );
}

function NameForm({
  name,
  onSaved,
}: {
  name: string;
  onSaved: (next: Profile) => void;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const [typed, setTyped] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = typed.trim();
  return (
    <SheetBody title={t('profile.editName')} error={error}>
      <AuthField
        label={t('profile.name')}
        icon="user"
        value={typed}
        onChange={setTyped}
        inputProps={{ autoFocus: true, autoComplete: 'name', maxLength: 120 }}
      />
      <Button
        label={t('profile.saveName')}
        busy={busy}
        disabled={next === '' || next === name}
        onPress={() => {
          setBusy(true);
          setError(null);
          api
            .patch<Profile>(
              '/users/me',
              { displayName: next },
              { idempotencyKey: `name:${Date.now()}` },
            )
            .then(onSaved)
            .catch((caught: unknown) => setError(refusalText(caught, 'profile.nameFailed', t)))
            .finally(() => setBusy(false));
        }}
      />
    </SheetBody>
  );
}

/** "USER" → "User", "RISK_MANAGER" → "Risk manager". */
function roleWords(role: string): string {
  const words = role.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
