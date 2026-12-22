import { box, boxTitle } from '../../lib/surfaces';
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { AccountTypeBadge } from '../../components/account-type';
import { useDockSpace } from '../../components/dock';
import { Icon, type IconName } from '../../components/icons';
import { Person } from '../../components/person';
import { Stage } from '../../components/stage';
import { useAccounts } from '../../lib/accounts';
import { groupDigits } from '../../lib/format';
import { useT } from '../../lib/i18n';
import type { MessageKey } from '../../lib/messages';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';

interface Me {
  email: string;
  displayName: string;
}

/**
 * Everything that is not a price or a trade: who you are, which account you
 * are on, your notices, security and settings — and signing
 * out, at the bottom where it is not pressed by accident.
 */
export default function More(): React.ReactElement {
  const t = useT();
  const { api, signOut } = useSession();
  const router = useRouter();
  const { accounts, selected, select } = useAccounts();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    void api
      .get<Me>('/users/me')
      .then(setMe)
      .catch(() => setMe(null));
  }, [api]);

  const dockSpace = useDockSpace();
  const row = (icon: IconName, label: MessageKey, href: Href, last = false) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      onPress={() => router.push(href)}
      style={({ pressed }) => [
        styles.row,
        last ? styles.rowLast : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.iconBox}>
        <Icon name={icon} color={theme.colors.accent} size={19} />
      </View>
      <Text style={styles.rowLabel}>{t(label)}</Text>
      <Icon name="chevron" color={theme.colors.textFaint} size={17} />
    </Pressable>
  );

  return (
    <View style={styles.screen}>
      <Stage title={t('tab.more')}>
        <Person name={me?.displayName} line={me?.email} />
      </Stage>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: dockSpace }]}
        showsVerticalScrollIndicator={false}
      >
        {accounts.length === 0 ? null : (
          <View style={styles.group}>
            <Text style={styles.groupTitle}>{t('more.accounts')}</Text>
            {accounts.map((account, index) => {
              const active = account.id === selected?.id;
              return (
                <Pressable
                  key={account.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  onPress={() => select(account.id)}
                  style={({ pressed }) => [
                    styles.row,
                    index === accounts.length - 1 ? styles.rowLast : null,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <AccountTypeBadge type={account.type} small />
                  <Text style={styles.rowLabel}>
                    #{account.number} · {account.currency}
                  </Text>
                  <Text style={styles.balance}>{groupDigits(account.balance)}</Text>
                  {active ? <Icon name="check" color={theme.colors.accent} size={19} /> : null}
                </Pressable>
              );
            })}
          </View>
        )}

        <View style={styles.group}>
          {row('account', 'screen.account', '/(tabs)')}
          {row('bell', 'screen.notifications', '/(tabs)/notifications')}
          {row('shield', 'screen.profile', '/(tabs)/profile')}
          {row('gear', 'screen.settings', '/(tabs)/settings', true)}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void signOut().then(() => router.replace('/login'));
          }}
          style={({ pressed }) => [
            styles.group,
            styles.row,
            styles.rowLast,
            pressed ? styles.pressed : null,
          ]}
        >
          <View style={[styles.iconBox, { backgroundColor: theme.colors.sellTint }]}>
            <Icon name="logout" color={theme.colors.negative} size={19} />
          </View>
          <Text style={[styles.rowLabel, { color: theme.colors.negative }]}>
            {t('common.signOut')}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  content: { paddingHorizontal: theme.spacing(2), gap: theme.spacing(1.5) },
  group: { ...box(), overflow: 'hidden' },
  iconBox: {
    width: theme.control.sm,
    height: theme.control.sm,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupTitle: {
    ...boxTitle(),
    paddingHorizontal: theme.spacing(2),
    paddingTop: theme.spacing(1.75),
    paddingBottom: theme.spacing(0.5),
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.5),
    paddingHorizontal: theme.spacing(2),
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  rowLast: { borderBottomWidth: 0 },
  pressed: { backgroundColor: theme.colors.surfaceRaised },
  rowLabel: {
    fontFamily: theme.font.semibold,
    flex: 1,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  balance: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
}));
