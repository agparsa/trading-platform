import React from 'react';
import { Tabs } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountHeaderChip } from '../../components/account-type';
import { Icon, type IconName } from '../../components/icons';
import { BackButton } from '../../components/ui';
import { useT } from '../../lib/i18n';
import type { MessageKey } from '../../lib/messages';
import { theme } from '../../lib/theme';

/**
 * Five tabs, the way a phone trading terminal has them: prices, a chart,
 * what is open, what has closed, and everything else.
 *
 * The screens that used to be tabs of their own — the account, positions,
 * orders, notifications, profile, settings — are still routes (`href: null`
 * keeps them out of the bar): Trade shows positions and orders together under
 * the account's figures, and More leads to the rest. Eight tabs on a phone
 * left each one a label nobody could read.
 */
const VISIBLE: ReadonlyArray<{ name: string; title: MessageKey; icon: IconName }> = [
  { name: 'market', title: 'tab.quotes', icon: 'quotes' },
  { name: 'chart', title: 'tab.chart', icon: 'chart' },
  { name: 'trade', title: 'tab.trade', icon: 'trade' },
  { name: 'history', title: 'tab.history', icon: 'history' },
  { name: 'more', title: 'tab.more', icon: 'more' },
];

const HIDDEN: ReadonlyArray<{ name: string; title: MessageKey }> = [
  { name: 'index', title: 'screen.account' },
  { name: 'positions', title: 'screen.positions' },
  { name: 'orders', title: 'screen.orders' },
  { name: 'notifications', title: 'screen.notifications' },
  { name: 'profile', title: 'screen.profile' },
  { name: 'settings', title: 'screen.settings' },
];

export default function TabsLayout(): React.ReactElement {
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      initialRouteName="market"
      screenOptions={{
        headerStyle: { backgroundColor: theme.colors.background },
        headerTintColor: theme.colors.text,
        headerShadowVisible: false,
        headerTitleStyle: {
          fontFamily: theme.font.bold,
          fontSize: theme.type.heading + 2,
          letterSpacing: -0.2,
        },
        headerTitleAlign: 'left',
        tabBarStyle: {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          // Above the phone's own navigation bar, not under it: the app draws
          // edge to edge, so the bar adds the system inset itself.
          // Tall enough for the pill and its label: at 60 the label's
          // descenders were cut off ("Quotes", "History").
          height: 66 + insets.bottom,
          paddingTop: 0,
          paddingBottom: Math.max(insets.bottom, 8),
        },
        tabBarActiveTintColor: theme.colors.accent,
        tabBarInactiveTintColor: theme.colors.textFaint,
        tabBarLabelStyle: {
          fontFamily: theme.font.semibold,
          fontSize: theme.type.caption,
          lineHeight: 15,
          marginTop: 2,
        },
        sceneStyle: { backgroundColor: theme.colors.background },
        // Demo or live, and which account, on every tab.
        headerRight: () => <AccountHeaderChip />,
      }}
    >
      {VISIBLE.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.title),
            // The active tab is lit like a selected instrument: a bar of the
            // signal colour along its top edge, and the icon in that colour.
            tabBarIcon: ({ color, focused }) => (
              <View style={{ alignItems: 'center' }}>
                <View
                  style={{
                    width: 28,
                    height: 3,
                    borderRadius: 2,
                    marginBottom: 7,
                    backgroundColor: focused ? theme.colors.accent : 'transparent',
                  }}
                />
                <Icon name={tab.icon} color={String(color)} />
              </View>
            ),
          }}
        />
      ))}
      {HIDDEN.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.title),
            href: null,
            headerLeft: () => <BackButton />,
            // The account screen is the account; the chip would only repeat it.
            ...(tab.name === 'index' ? { headerRight: () => null } : {}),
          }}
        />
      ))}
    </Tabs>
  );
}
