import React, { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { SignInMethodsResponse } from '@tp/shared-types';
import { useDockSpace } from '../../components/dock';
import { Icon } from '../../components/icons';
import { Ring } from '../../components/ring';
import { Row } from '../../components/rows';
import { SignInMethods } from '../../components/sign-in-methods';
import { Stage } from '../../components/stage';
import { TwoFactor, type TwoFactorStatus } from '../../components/two-factor';
import { Button, Card, ErrorNote, Screen, SkeletonRows, Toggle } from '../../components/ui';
import { useAppLock } from '../../lib/app-lock';
import { shortMoment } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { MESSAGES, refusalText, type MessageKey } from '../../lib/messages';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';
import { usePull, useRead } from '../../lib/use-read';

/** A rotation family: one sign-in, however often its token has rotated. */
interface SessionSummary {
  id: string;
  device: string;
  ipAddress: string | null;
  signedInAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

interface DeviceSummary {
  id: string;
  platform: string;
  model: string | null;
  appVersion: string | null;
  hasPushToken: boolean;
  pushTokenFingerprint: string | null;
  pushTokenRejectedAt: string | null;
  isActive: boolean;
  lastSeenAt: string;
}

interface SecurityEvent {
  id: string;
  kind: string;
  severity: 'INFO' | 'NOTICE' | 'WARNING';
  ipAddress: string | null;
  at: string;
  /** Somebody else did it: staff, or the platform. */
  byOther: boolean;
}

interface Everything {
  emailVerified: boolean;
  methods: SignInMethodsResponse;
  twoFactor: TwoFactorStatus;
  sessions: readonly SessionSummary[];
  devices: readonly DeviceSummary[];
  events: readonly SecurityEvent[];
}

/** As many of each list as answer "is one of these not me"; the rest are asked for. */
const AT_FIRST = 5;

/**
 * What protects the account, who can get into it, and who has.
 *
 * One screen, because it is one question asked three ways, and somebody who has
 * just seen a sign-in that was not theirs should find the password, the sessions
 * and the devices under it, not in three other places.
 *
 * The card of devices used to be titled "Devices receiving notifications" and
 * its button said "Remove", which was the truth at the time and a trap: it
 * stopped the notices and left the phone signed in. Revoking a device ends the
 * sessions it holds, so the card is titled for access and the button says so.
 */
export default function Security(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const lock = useAppLock();
  const dockSpace = useDockSpace();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allEvents, setAllEvents] = useState(false);
  const [allSessions, setAllSessions] = useState(false);

  const read = useRead<Everything>(
    useCallback(async () => {
      const [me, methods, twoFactor, sessions, devices, { events }] = await Promise.all([
        api.get<{ emailVerified: boolean }>('/users/me'),
        api.get<SignInMethodsResponse>('/auth/external'),
        api.get<TwoFactorStatus>('/auth/2fa'),
        api.get<SessionSummary[]>('/auth/sessions'),
        api.get<DeviceSummary[]>('/devices'),
        api.get<{ events: SecurityEvent[] }>('/security/events', { query: { limit: 40 } }),
      ]);
      return {
        emailVerified: me.emailVerified,
        methods,
        twoFactor,
        sessions,
        devices: devices.filter((device) => device.isActive),
        events,
      };
    }, [api]),
  );
  const pull = usePull(read.reload);
  const all = read.data;

  const ending = (id: string, fallback: MessageKey, asked: Promise<unknown>) => {
    setBusy(id);
    setError(null);
    asked
      .then(read.reload)
      .catch((caught: unknown) => setError(refusalText(caught, fallback, t)))
      .finally(() => setBusy(null));
  };
  const endSession = (id: string) =>
    ending(
      id,
      'profile.endFailed',
      api.delete(`/auth/sessions/${id}`, { idempotencyKey: `end:${id}` }),
    );
  const revokeDevice = (id: string) =>
    ending(
      id,
      'profile.revokeFailed',
      api.delete(`/devices/${id}`, { idempotencyKey: `end:${id}` }),
    );

  /** Every sign-in but this one, one after another: the server ends them singly. */
  const endOthers = async (sessions: readonly SessionSummary[]) => {
    setBusy('others');
    setError(null);
    try {
      for (const session of sessions) {
        await api.delete(`/auth/sessions/${session.id}`, { idempotencyKey: `end:${session.id}` });
      }
    } catch (caught) {
      setError(refusalText(caught, 'profile.endFailed', t));
    }
    await read.reload();
    setBusy(null);
  };

  const steps: ReadonlyArray<{ done: boolean; step: MessageKey }> =
    all === null
      ? []
      : [
          { done: all.emailVerified, step: 'security.step.email' },
          { done: all.twoFactor.enabled, step: 'security.step.twoFactor' },
          // Not held against a phone that has nothing to lock with.
          ...(lock.possible
            ? [{ done: lock.enabled, step: 'security.step.lock' as MessageKey }]
            : []),
        ];
  const on = steps.filter((one) => one.done).length;
  const next = steps.find((one) => !one.done);

  return (
    <View style={{ flex: 1 }}>
      <Stage title={t('screen.security')} back right={null} arc={false}>
        <View style={styles.standing}>
          <Ring size={76} stroke={7} share={steps.length === 0 ? null : on / steps.length}>
            <Icon name="shield" color={theme.colors.inkText} size={28} />
          </Ring>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.standingTitle}>
              {all === null ? '…' : t('profile.protections', { on, total: steps.length })}
            </Text>
            <Text style={styles.standingLine}>
              {all === null
                ? ''
                : next === undefined
                  ? t('security.allOn')
                  : t('security.lead', { step: t(next.step) })}
            </Text>
          </View>
        </View>
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: dockSpace }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={pull}
        >
          {error === null ? null : <ErrorNote message={error} />}
          {read.failed === null ? null : <ErrorNote message={t('security.loadFailed')} />}
          {all === null ? (
            read.failed === null ? (
              <SkeletonRows label={t('common.loading')} />
            ) : null
          ) : (
            <>
              <SignInMethods
                methods={all.methods}
                onChanged={(methods) => {
                  if (methods === undefined) void read.reload();
                  else read.put({ ...all, methods });
                }}
              />
              <TwoFactor
                status={all.twoFactor}
                passwordSet={all.methods.passwordSet}
                onChanged={() => void read.reload()}
              />
              <AppLockCard />

              <Card title={t('profile.sessions')}>
                {(allSessions ? all.sessions : all.sessions.slice(0, AT_FIRST)).map((session) => (
                  <Row
                    key={session.id}
                    icon="globe"
                    tone={session.current ? 'good' : 'plain'}
                    title={
                      session.current
                        ? `${session.device}, ${t('profile.thisDevice')}`
                        : session.device
                    }
                    detail={`${session.ipAddress ?? t('profile.unknownAddress')}\n${t(
                      'profile.lastSeen',
                      { when: shortMoment(session.lastSeenAt) },
                    )}`}
                    action={
                      session.current ? undefined : (
                        <Button
                          label={t('profile.end')}
                          variant="quiet"
                          size="sm"
                          busy={busy === session.id}
                          onPress={() => endSession(session.id)}
                          style={{ marginTop: 0 }}
                        />
                      )
                    }
                    last={all.sessions.length === 1}
                  />
                ))}
                {allSessions || all.sessions.length <= AT_FIRST ? null : (
                  <Button
                    label={`${t('common.more')} (${all.sessions.length - AT_FIRST})`}
                    variant="quiet"
                    size="sm"
                    onPress={() => setAllSessions(true)}
                    style={{ marginTop: theme.spacing(1.5) }}
                  />
                )}
                {all.sessions.length <= 2 ? null : (
                  <Button
                    label={t('security.endOthers')}
                    variant="outline"
                    size="sm"
                    busy={busy === 'others'}
                    onPress={() => void endOthers(all.sessions.filter((one) => !one.current))}
                  />
                )}
              </Card>

              {all.devices.length === 0 ? null : (
                <Card title={t('profile.devices')}>
                  {all.devices.map((device, index) => (
                    <Row
                      key={device.id}
                      icon="phone"
                      tone="plain"
                      title={device.model ?? PLATFORM[device.platform] ?? device.platform}
                      detail={[
                        device.hasPushToken && device.pushTokenRejectedAt === null
                          ? t('profile.pushOn', { fingerprint: device.pushTokenFingerprint ?? '…' })
                          : t('profile.pushOff'),
                        ...(device.appVersion === null ? [] : [`v${device.appVersion}`]),
                      ].join(', ')}
                      action={
                        <Button
                          label={t('profile.revoke')}
                          variant="quiet"
                          size="sm"
                          busy={busy === device.id}
                          onPress={() => revokeDevice(device.id)}
                          style={{ marginTop: 0 }}
                        />
                      }
                      last={index === all.devices.length - 1}
                    />
                  ))}
                </Card>
              )}

              <Card title={t('activity.title')}>
                {all.events.length === 0 ? (
                  <Text style={styles.note}>{t('activity.empty')}</Text>
                ) : (
                  <>
                    {(allEvents ? all.events : all.events.slice(0, AT_FIRST)).map((event) => (
                      <Row
                        key={event.id}
                        icon={event.severity === 'WARNING' ? 'shield' : 'check'}
                        tone={
                          event.severity === 'WARNING'
                            ? 'bad'
                            : event.severity === 'NOTICE'
                              ? 'caution'
                              : 'plain'
                        }
                        title={eventWords(event.kind, t)}
                        detail={[
                          shortMoment(event.at),
                          ...(event.byOther
                            ? [t('activity.byStaff')]
                            : event.ipAddress === null
                              ? []
                              : [t('activity.from', { ip: event.ipAddress })]),
                        ].join(', ')}
                      />
                    ))}
                    {allEvents || all.events.length <= AT_FIRST ? null : (
                      <Button
                        label={t('common.more')}
                        variant="quiet"
                        size="sm"
                        onPress={() => setAllEvents(true)}
                        style={{ marginTop: theme.spacing(1.5) }}
                      />
                    )}
                    <Text style={styles.note}>{t('activity.notYou')}</Text>
                  </>
                )}
              </Card>
            </>
          )}
        </ScrollView>
      </Screen>
    </View>
  );
}

const PLATFORM: Readonly<Record<string, string>> = { ANDROID: 'Android', IOS: 'iOS', WEB: 'Web' };

function eventWords(kind: string, t: ReturnType<typeof useT>): string {
  const key = `secev.${kind}`;
  return key in MESSAGES.en ? t(key as MessageKey) : kind;
}

/** Whether opening the app asks who is holding the phone. */
function AppLockCard(): React.ReactElement {
  const t = useT();
  const lock = useAppLock();
  const [refused, setRefused] = useState(false);
  return (
    <Card title={t('lock.title')}>
      <Row
        icon="fingerprint"
        tone={lock.enabled ? 'good' : 'plain'}
        title={t(lock.enabled ? 'common.on' : 'common.off')}
        detail={t(
          refused
            ? 'lock.failed'
            : lock.enabled
              ? 'lock.on'
              : lock.possible
                ? 'lock.off'
                : 'lock.none',
        )}
        detailTone={refused ? 'bad' : undefined}
        action={
          <Toggle
            label={t('lock.title')}
            value={lock.enabled}
            disabled={!lock.possible && !lock.enabled}
            onChange={(next) => {
              setRefused(false);
              void lock.setEnabled(next).then((asked) => setRefused(asked !== 'open'));
            }}
          />
        }
        last
      />
    </Card>
  );
}

const styles = themedStyles(() => ({
  standing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(2),
    marginTop: theme.spacing(1.5),
  },
  standingTitle: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading,
    letterSpacing: -0.4,
  },
  standingLine: {
    fontFamily: theme.font.regular,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
    lineHeight: 18,
    marginTop: 3,
  },
  note: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    lineHeight: 18,
    marginTop: theme.spacing(1.5),
  },
}));
