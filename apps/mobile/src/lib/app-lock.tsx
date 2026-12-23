import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { useT } from './i18n';
import { asksAgain, whatCameOfIt, type Asked } from './lock-rule';
import { secureStore } from './secure-store';
import { useSession } from './session';
import { theme } from './theme';

interface LockValue {
  /** Whether this phone has a fingerprint, a face or a code to ask for. */
  readonly possible: boolean;
  readonly enabled: boolean;
  readonly locked: boolean;
  /** Asks first, in both directions: a lock anybody can take off is not one. */
  setEnabled(next: boolean): Promise<Asked>;
  unlock(): Promise<Asked>;
}

const KEY = 'tp.lock';
const LockContext = createContext<LockValue>({
  possible: false,
  enabled: false,
  locked: false,
  setEnabled: async () => 'gone',
  unlock: async () => 'gone',
});

/** Asks the phone who is holding it. The phone answers yes or no, and tells nobody else. */
async function ask(promptMessage: string, cancelLabel: string): Promise<Asked> {
  try {
    return whatCameOfIt(
      await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel }),
    );
  } catch {
    // No such thing on this device: the browser preview.
    return 'gone';
  }
}

/**
 * The app's own lock, for a phone that is passed around: the fingerprint, the
 * face or the code the phone already knows, asked for when the app is opened and
 * when it comes back after a while.
 *
 * It keeps people out of the app; it is not what keeps them out of the account.
 * Nothing is unlocked by it at the server, and no token waits on it. Chosen on
 * this phone, kept on this phone, and gone with a sign-out: whoever signs in next
 * brings a password, and chooses for themselves.
 */
export function AppLockProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const t = useT();
  const { loading, signedIn } = useSession();
  const [enabled, setOn] = useState<boolean | null>(null);
  const [locked, setLocked] = useState(false);
  const [possible, setPossible] = useState(false);

  useEffect(() => {
    void secureStore
      .get(KEY)
      .catch(() => null)
      .then((kept) => {
        setOn(kept === '1');
        setLocked(kept === '1');
      });
  }, []);

  useEffect(() => {
    if (loading || signedIn || enabled === null) return;
    setLocked(false);
    setOn(false);
    void secureStore.remove(KEY).catch(() => undefined);
  }, [enabled, loading, signedIn]);

  // Read by a listener that is added once.
  const now = useRef({ enabled: false, signedIn: false });
  now.current = { enabled: enabled === true, signedIn };
  useEffect(() => {
    const look = () =>
      LocalAuthentication.getEnrolledLevelAsync()
        .then((level) => setPossible(level !== LocalAuthentication.SecurityLevel.NONE))
        .catch(() => setPossible(false));
    void look();
    let leftAt: number | null = null;
    const watched = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        leftAt ??= Date.now();
        return;
      }
      if (asksAgain({ ...now.current, leftAt, now: Date.now() })) setLocked(true);
      leftAt = null;
      // They may be back from setting a fingerprint up.
      void look();
    });
    return () => watched.remove();
  }, []);

  const setEnabled = useCallback(
    async (next: boolean) => {
      const asked = await ask(t(next ? 'lock.promptOn' : 'lock.promptOff'), t('common.cancel'));
      if (asked !== 'open') return asked;
      await (next ? secureStore.set(KEY, '1') : secureStore.remove(KEY));
      setOn(next);
      return asked;
    },
    [t],
  );

  const unlock = useCallback(async () => {
    const asked = await ask(t('lock.prompt', { name: t('app.name') }), t('common.cancel'));
    if (asked === 'open') setLocked(false);
    return asked;
  }, [t]);

  const value = useMemo<LockValue>(
    () => ({
      possible,
      enabled: enabled === true,
      locked: locked && signedIn,
      setEnabled,
      unlock,
    }),
    [possible, enabled, locked, signedIn, setEnabled, unlock],
  );

  // Nothing until it is known: a screen of somebody's positions, shown for an
  // instant and then covered, has been shown.
  if (enabled === null) return <View style={{ flex: 1, backgroundColor: theme.colors.ink }} />;
  return <LockContext.Provider value={value}>{children}</LockContext.Provider>;
}

export function useAppLock(): LockValue {
  return useContext(LockContext);
}
