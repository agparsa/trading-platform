import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../lib/session';
import { AccountsProvider } from '../lib/accounts';
import { FeaturesProvider } from '../lib/features';
import { LiveProvider } from '../lib/live';
import { OpenBookProvider } from '../lib/open-book';
import { OneTapProvider } from '../lib/one-tap';
import { OneTapNotice } from '../components/one-tap';
import { AlertWatch } from '../components/alert-watch';
import { MomentOverlay } from '../components/moment-overlay';
import { LocaleProvider, useT } from '../lib/i18n';
import { useFonts } from 'expo-font';
import { View } from 'react-native';
import { FONT_FILES } from '../lib/fonts';
import { theme } from '../lib/theme';
import { AppearanceProvider, RememberRoute } from '../lib/appearance';
import { TourProvider } from '../lib/tour';
import { AppLockProvider } from '../lib/app-lock';
import { LockScreen } from '../components/lock-screen';
import { Tour } from '../components/tour';
import { UpdateSheet } from '../components/update-notice';
import { Stage } from '../components/stage';

export default function RootLayout(): React.ReactElement {
  // A dark screen for the instant the faces load, rather than a flash of the
  // system font. A face that fails to load falls back to the system's.
  const [fontsLoaded, fontsFailed] = useFonts(FONT_FILES);
  if (!fontsLoaded && fontsFailed === null) {
    return <View style={{ flex: 1, backgroundColor: theme.colors.ink }} />;
  }
  return (
    <SafeAreaProvider>
      {/* Outermost after the safe area: every screen, the sign-in form
          included, speaks the chosen language and lays out in its direction. */}
      <LocaleProvider>
        <SessionProvider>
          <AppLockProvider>
            {/* Inside the session, because the flags are the signed-in firm's. */}
            <FeaturesProvider>
              {/* Above the navigator: the ticket lives outside the tabs, and it
                must act on the same account the tabs are showing. */}
              <AccountsProvider>
                {/* One socket for every screen: the tabs and the ticket read it. */}
                <LiveProvider>
                  {/* The open positions, once: the Trade tab, the chart and every
                    button that opens or closes one share this list. */}
                  <OpenBookProvider>
                    {/* Under the socket and the account: a one-tap order goes to
                      the account on screen, and sounds like any other fill. */}
                    <OneTapProvider>
                      {/* Re-rendered whole when the scheme changes; see
                        AppearanceProvider. */}
                      <TourProvider>
                        <AppearanceProvider>
                          {(scheme) => (
                            <React.Fragment key={scheme}>
                              {/* The head of every screen is ink, day and night. */}
                              <StatusBar style="light" />
                              <AppStack />
                              <RememberRoute />
                              <OneTapNotice />
                              <AlertWatch />
                              <MomentOverlay />
                              <Tour />
                              <UpdateSheet />
                              <LockScreen />
                            </React.Fragment>
                          )}
                        </AppearanceProvider>
                      </TourProvider>
                    </OneTapProvider>
                  </OpenBookProvider>
                </LiveProvider>
              </AccountsProvider>
            </FeaturesProvider>
          </AppLockProvider>
        </SessionProvider>
      </LocaleProvider>
    </SafeAreaProvider>
  );
}

/**
 * Which screens there are, by whether somebody is signed in.
 *
 * Signing out used to be each screen's to follow up with a trip to the sign-in
 * page, and one of the two that offered it did not: it left a profile that could
 * load nothing, with nowhere to go. And a session ended from another device left
 * every screen like that. The screens are not there any more; the way in is.
 */
function AppStack(): React.ReactElement {
  const t = useT();
  const { signedIn } = useSession();
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: theme.colors.background },
        header: ({ options }) => <Stage title={options.title ?? ''} back />,
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      {/* Where a provider leaves somebody: on the way in, or connecting one more. */}
      <Stack.Screen name="auth/external" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false, title: t('screen.signIn') }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {/* The chart names itself once it knows the symbol; the ticket draws its
            own stage, with the price it would trade at. */}
        <Stack.Screen name="chart/[symbol]" options={{ title: '' }} />
        <Stack.Screen name="trade/[symbol]" options={{ headerShown: false }} />
        <Stack.Screen name="instrument/[symbol]" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}
