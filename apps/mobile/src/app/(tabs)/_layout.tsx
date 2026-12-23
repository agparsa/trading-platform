import React from 'react';
import { Tabs } from 'expo-router';
import { Dock } from '../../components/dock';
import type { IconName } from '../../components/icons';
import { Stage } from '../../components/stage';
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
  { name: 'wallet', title: 'screen.wallet' },
  { name: 'performance', title: 'screen.performance' },
  { name: 'order-log', title: 'screen.orderLog' },
  { name: 'alerts', title: 'screen.alerts' },
  { name: 'notifications', title: 'screen.notifications' },
  { name: 'profile', title: 'screen.profile' },
  { name: 'security', title: 'screen.security' },
  { name: 'settings', title: 'screen.settings' },
];

/** Each shows its own figure on its stage: the equity, the balance, whose it is, how safe it is. */
const OWN_STAGE = new Set(['index', 'wallet', 'performance', 'alerts', 'profile', 'security']);

/** Lists are the sheet itself; these are boxes on the page. */
const ON_PAGE = new Set([
  'more',
  'index',
  'wallet',
  'performance',
  'alerts',
  'profile',
  'security',
  'settings',
]);
const sheetOf = (name: string | undefined) =>
  name !== undefined && ON_PAGE.has(name) ? 'background' : 'surface';

export default function TabsLayout(): React.ReactElement {
  const t = useT();
  return (
    <Tabs
      initialRouteName="market"
      tabBar={(props) => (
        <Dock
          {...props}
          tabs={VISIBLE.map((tab) => ({ ...tab, label: t(tab.title) }))}
          pageOf={sheetOf}
        />
      )}
      // Each tab draws its own stage, with the figure it is for; the screens
      // reached from More share one with their name and the way back.
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.colors.background },
      }}
    >
      {VISIBLE.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.title),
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
            headerShown: !OWN_STAGE.has(tab.name),
            header: () => <Stage title={t(tab.title)} back sheet={sheetOf(tab.name)} />,
          }}
        />
      ))}
    </Tabs>
  );
}
