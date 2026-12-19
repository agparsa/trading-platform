import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import * as SystemUI from 'expo-system-ui';
import { secureStore } from './secure-store';
import { currentScheme, setScheme, theme, type Scheme } from './theme';

/** What the trader chose: follow the phone, or always one scheme. */
export type AppearancePreference = 'system' | 'dark' | 'light';

interface AppearanceValue {
  readonly preference: AppearancePreference;
  readonly scheme: Scheme;
  setPreference(next: AppearancePreference): void;
}

const KEY = 'tp.appearance';
const AppearanceContext = createContext<AppearanceValue>({
  preference: 'light',
  scheme: 'light',
  setPreference: () => undefined,
});

export function schemeFor(
  preference: AppearancePreference,
  system: string | null | undefined,
): Scheme {
  if (preference === 'system') return system === 'light' ? 'light' : 'dark';
  return preference;
}

/**
 * Light, dark, or the phone's own setting, remembered on this device.
 *
 * The colours are read when a screen renders (`theme.colors`, `themedStyles`),
 * so a change of scheme re-renders what is on screen: the navigator below is
 * keyed by the scheme, and the screen the trader was on is put back, so
 * switching in Settings leaves them in Settings. The session, the socket and
 * the account sit above it and are not disturbed.
 */
export function AppearanceProvider({
  children,
}: {
  children: (scheme: Scheme) => React.ReactNode;
}): React.ReactElement | null {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<AppearancePreference | null>(null);

  useEffect(() => {
    void secureStore
      .get(KEY)
      .then((stored) =>
        // The day desk unless the trader chose otherwise, as the web opens.
        setPreferenceState(stored === 'dark' || stored === 'system' ? stored : 'light'),
      )
      .catch(() => setPreferenceState('light'));
  }, []);

  const setPreference = useCallback((next: AppearancePreference) => {
    setPreferenceState(next);
    void secureStore.set(KEY, next).catch(() => undefined);
  }, []);

  const scheme = schemeFor(preference ?? 'light', system);
  // Applied while rendering, before any child reads a colour.
  if (currentScheme() !== scheme) setScheme(scheme);

  // The native window behind the app: what shows under the keyboard and
  // between screens must not stay dark in light mode.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.background).catch(() => undefined);
  }, [scheme]);

  const value = useMemo(
    () => ({ preference: preference ?? 'light', scheme, setPreference }),
    [preference, scheme, setPreference],
  );
  // Nothing until the stored choice is known: a light-mode user would
  // otherwise see the app flash dark first.
  if (preference === null) return null;
  return <AppearanceContext.Provider value={value}>{children(scheme)}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceValue {
  return useContext(AppearanceContext);
}

/**
 * Puts the trader back on the screen they were on when the scheme changed.
 * Rendered inside the keyed navigator; remembers the route outside it.
 */
let returnTo: string | null = null;
export function RememberRoute(): null {
  const path = usePathname();
  const router = useRouter();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (returnTo !== null && returnTo !== path) {
        const target = returnTo;
        returnTo = null;
        router.replace(target as never);
        return;
      }
    }
    returnTo = path;
  }, [path, router]);
  return null;
}
