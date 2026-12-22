import React from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ChartView } from '../../components/chart-view';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Screen } from '../../components/ui';
import { theme } from '../../lib/theme';
import { useT } from '../../lib/i18n';

/** One instrument's chart, opened from anywhere that names it. */
export default function Chart(): React.ReactElement {
  const { symbol } = useLocalSearchParams<{ symbol: string }>();
  const router = useRouter();
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <Screen flush>
      <Stack.Screen options={{ title: String(symbol) }} />
      <ChartView symbol={String(symbol)} />
      <View
        style={{
          paddingHorizontal: theme.spacing(2),
          paddingBottom: Math.max(insets.bottom, theme.spacing(1.5)),
        }}
      >
        <Button label={t('chart.trade')} onPress={() => router.push(`/trade/${String(symbol)}`)} />
      </View>
    </Screen>
  );
}
