import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionButton, Shake } from './auth';
import { Icon } from './icons';
import { Wordmark } from './logo';
import { Ring } from './ring';
import { useAppLock } from '../lib/app-lock';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { theme, themedStyles } from '../lib/theme';

/** How long after an answer the app coming to the front is still that answer's doing. */
const SETTLED_MS = 1_500;

/**
 * What is seen until the phone says who is holding it. Over everything, sheets
 * included, and it asks by itself: once on appearing, and again whenever the app
 * comes to the front still locked.
 *
 * Behind it everything runs on. The way out for somebody whose phone no longer
 * has anything to ask with is the one that asks for a password.
 */
export function LockScreen(): React.ReactElement | null {
  const { locked } = useAppLock();
  if (!locked) return null;
  return <Locked />;
}

function Locked(): React.ReactElement {
  const t = useT();
  const insets = useSafeAreaInsets();
  const { signOut } = useSession();
  const { unlock } = useAppLock();
  const [came, setCame] = useState<'again' | 'gone' | null>(null);
  const [tries, setTries] = useState(0);
  const asking = useRef(false);
  const answeredAt = useRef(0);

  const ask = useCallback(async () => {
    // One question at a time: the phone refuses a second and calls it a failure.
    if (asking.current) return;
    asking.current = true;
    const asked = await unlock();
    asking.current = false;
    answeredAt.current = Date.now();
    if (asked === 'open') return;
    setCame(asked);
    setTries((count) => count + 1);
  }, [unlock]);

  useEffect(() => {
    if (AppState.currentState === 'active') void ask();
    const watched = AppState.addEventListener('change', (state) => {
      // The phone's own question can put the app behind it. Coming back from
      // having just answered that is not coming back to the app, and asking
      // again would never let somebody who pressed Cancel out of it.
      if (state === 'active' && Date.now() - answeredAt.current > SETTLED_MS) void ask();
    });
    return () => watched.remove();
  }, [ask]);

  return (
    <Modal
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      // Back leaves the app, as it does from the first screen of any other.
      onRequestClose={() => BackHandler.exitApp()}
    >
      <View
        style={[styles.screen, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 20 }]}
      >
        <LinearGradient
          colors={[theme.colors.inkLit, theme.colors.ink]}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.6, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Wordmark onInk name={t('app.name')} size={26} />
        <View style={styles.middle}>
          <Ring size={132} stroke={10} share={1}>
            <Icon name="lock" color={theme.colors.inkText} size={42} />
          </Ring>
          <Text style={styles.title}>{t('lock.locked')}</Text>
          <Shake signal={came === null ? null : `${came}${tries}`}>
            <Text style={[styles.line, came === null ? null : { color: theme.colors.inkWarn }]}>
              {t(came === null ? 'lock.hint' : came === 'gone' ? 'lock.gone' : 'lock.failed')}
            </Text>
          </Shake>
        </View>
        {came === 'gone' ? null : (
          <ActionButton label={t('lock.unlock')} onPress={() => void ask()} />
        )}
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => void signOut()}
          style={({ pressed }) => [styles.out, pressed ? { opacity: 0.6 } : null]}
        >
          <Text style={styles.outText}>{t('common.signOut')}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  screen: {
    flex: 1,
    paddingHorizontal: theme.spacing(3),
    backgroundColor: theme.colors.ink,
  },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.display,
    letterSpacing: -0.8,
    marginTop: theme.spacing(3),
  },
  line: {
    fontFamily: theme.font.regular,
    color: theme.colors.inkMuted,
    fontSize: theme.type.body,
    lineHeight: 22,
    textAlign: 'center',
    maxWidth: 300,
    marginTop: theme.spacing(1),
  },
  out: {
    alignSelf: 'center',
    minHeight: theme.control.md,
    justifyContent: 'center',
    marginTop: theme.spacing(1),
  },
  outText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.inkMuted,
    fontSize: theme.type.body,
  },
}));
