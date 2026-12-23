import React, { useCallback } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { AccountTypeBadge } from '../../components/account-type';
import { useDockSpace } from '../../components/dock';
import { Icon, type IconName } from '../../components/icons';
import { Person } from '../../components/person';
import { Row } from '../../components/rows';
import { Stage } from '../../components/stage';
import { Button, Card } from '../../components/ui';
import { UpdateCard } from '../../components/update-notice';
import type { Wallet } from '../../components/wallet-sheets';
import { shouldOfferChoice } from '../../lib/account-selection';
import { useAccounts } from '../../lib/accounts';
import { groupDigits } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { box } from '../../lib/surfaces';
import { theme, themedStyles } from '../../lib/theme';
import { useRead } from '../../lib/use-read';
import { moneyText } from '../../lib/wallet-rules';

/** What the tiles say of themselves; a part that could not be read is `null`. */
interface Glance {
  me: { email: string; displayName: string } | null;
  wallet: Wallet | null;
  waiting: number | null;
  unread: number | null;
}

/**
 * Everything that is not a price or a trade: the money and the record of it as
 * tiles, each saying what there is to say now, then you and this phone — and
 * signing out, at the bottom where it is not pressed by accident.
 */
export default function More(): React.ReactElement {
  const t = useT();
  const { api, signOut } = useSession();
  const router = useRouter();
  const { accounts, selected, select } = useAccounts();
  const dockSpace = useDockSpace();
  const home = selected?.currency ?? 'USD';

  const { data } = useRead<Glance>(
    useCallback(async () => {
      // Each by itself: a tile that cannot say its figure still leads somewhere.
      const or = <T,>(asked: Promise<T>) => asked.catch(() => null);
      const [me, wallets, alerts, notices] = await Promise.all([
        or(api.get<{ email: string; displayName: string }>('/users/me')),
        or(api.get<{ wallets: Wallet[] }>('/wallet')),
        or(api.get<{ alerts: unknown[] }>('/alerts', { query: { status: 'ACTIVE' } })),
        or(api.get<{ unread: number }>('/notifications/unread-count')),
      ]);
      return {
        me,
        wallet: wallets?.wallets.find((one) => one.currency === home) ?? null,
        waiting: alerts?.alerts.length ?? null,
        unread: notices?.unread ?? null,
      };
    }, [api, home]),
  );
  const wallet = data?.wallet ?? null;
  const waiting = data?.waiting ?? 0;
  const unread = data?.unread ?? 0;

  return (
    <View style={styles.screen}>
      <Stage title={t('tab.more')}>
        <Person name={data?.me?.displayName} line={data?.me?.email} />
      </Stage>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: dockSpace }]}
        showsVerticalScrollIndicator={false}
      >
        <UpdateCard />
        <View style={styles.tiles}>
          <Tile
            icon="wallet"
            title={t('screen.wallet')}
            line={wallet === null ? t('wallet.about') : moneyText(wallet.balance, wallet.currency)}
            strong={wallet !== null}
            href="/(tabs)/wallet"
          />
          <Tile
            icon="curve"
            title={t('screen.performance')}
            line={t('stats.about')}
            href="/(tabs)/performance"
          />
          <Tile
            icon="clock"
            title={t('screen.alerts')}
            line={waiting === 0 ? t('palerts.about') : t('palerts.waiting', { n: waiting })}
            strong={waiting > 0}
            href="/(tabs)/alerts"
          />
          <Tile
            icon="list"
            title={t('screen.orderLog')}
            line={t('olog.about')}
            href="/(tabs)/order-log"
          />
          <Tile
            icon="account"
            title={t('screen.account')}
            line={
              selected === null
                ? '—'
                : `#${selected.number}, ${t(selected.type === 'LIVE' ? 'account.type.LIVE' : 'account.type.DEMO')}`
            }
            href="/(tabs)"
          />
          <Tile
            icon="bell"
            title={t('screen.notifications')}
            line={unread === 0 ? t('more.notices') : t('more.unread', { n: unread })}
            strong={unread > 0}
            href="/(tabs)/notifications"
          />
        </View>

        {!shouldOfferChoice(accounts) ? null : (
          <Card title={t('more.accounts')}>
            <View accessibilityRole="radiogroup">
              {accounts.map((account, index) => {
                const active = account.id === selected?.id;
                return (
                  <Pressable
                    key={account.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => select(account.id)}
                    style={({ pressed }) => [
                      styles.account,
                      index === accounts.length - 1 ? styles.last : null,
                      pressed ? { opacity: 0.6 } : null,
                    ]}
                  >
                    <AccountTypeBadge type={account.type} small />
                    <Text style={styles.number}>#{account.number}</Text>
                    <Text style={styles.balance}>
                      {groupDigits(account.balance)} {account.currency}
                    </Text>
                    <View style={styles.mark}>
                      {active ? <Icon name="check" color={theme.colors.accent} size={19} /> : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </Card>
        )}

        <Card title={t('more.you')}>
          <Row
            icon="user"
            title={t('screen.profile')}
            detail={t('more.aboutProfile')}
            onPress={() => router.push('/(tabs)/profile')}
          />
          <Row
            icon="shield"
            title={t('screen.security')}
            detail={t('more.aboutSecurity')}
            onPress={() => router.push('/(tabs)/security')}
          />
          <Row
            icon="gear"
            title={t('screen.settings')}
            detail={t('more.aboutSettings')}
            onPress={() => router.push('/(tabs)/settings')}
            last
          />
        </Card>

        <Button
          label={t('common.signOut')}
          icon="logout"
          variant="secondary"
          onPress={() => void signOut()}
          style={{ marginTop: 0 }}
        />
      </ScrollView>
    </View>
  );
}

/** One way on: what it is, and the one thing worth knowing of it from here. */
function Tile({
  icon,
  title,
  line,
  strong = false,
  href,
}: {
  icon: IconName;
  title: string;
  line: string;
  /** A figure, rather than a sentence about what is there. */
  strong?: boolean;
  href: Href;
}): React.ReactElement {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${line}`}
      onPress={() => router.push(href)}
      style={({ pressed }) => [styles.tile, pressed ? styles.tilePressed : null]}
    >
      <View style={styles.tileIcon}>
        <Icon name={icon} color={theme.colors.accent} size={20} />
      </View>
      <Text style={styles.tileTitle}>{title}</Text>
      <Text style={[styles.tileLine, strong ? styles.tileStrong : null]} numberOfLines={2}>
        {line}
      </Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(2) },
  tiles: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing(1.25),
    marginBottom: theme.spacing(1.5),
  },
  tile: {
    ...box(),
    flexGrow: 1,
    flexBasis: '46%',
    padding: theme.spacing(1.75),
  },
  tilePressed: { transform: [{ scale: 0.98 }], opacity: 0.85 },
  tileIcon: {
    width: theme.control.sm,
    height: theme.control.sm,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing(1.25),
  },
  tileTitle: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    letterSpacing: -0.1,
  },
  tileLine: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    lineHeight: 18,
    marginTop: 2,
  },
  tileStrong: { fontFamily: theme.font.semibold, color: theme.colors.accent },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    minHeight: theme.control.lg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  last: { borderBottomWidth: 0 },
  number: {
    flex: 1,
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  balance: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  mark: { width: 20, alignItems: 'center' },
}));
