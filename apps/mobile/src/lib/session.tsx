import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Application from 'expo-application';
import * as Localization from 'expo-localization';
import type { ApiClient } from '@tp/api-client';
import {
  isExternalNeeds,
  isTwoFactorChallenge,
  type NotificationCategory,
  type AuthTokenResponse,
  type ExternalNeed,
  type ExternalSignInResponse,
  type NotificationSettingsDto,
  type SignInResponse,
} from '@tp/shared-types';
import { ask, createApi, toTokens, tokenStore } from './api';
import { Farewell } from './farewell';
import { rememberedAccount } from './remembered-account';
import { secureStore } from './secure-store';
import { SessionOver, saysSessionIsOver, type TokenStore } from './token-store';
import {
  configureChannels,
  installForegroundHandler,
  platformOf,
  requestPushToken,
} from './notifications';
import { TradingEventHandler, toTradingEvent } from './trading-events';
import { ExpoSoundPlayer, silentPlayer, type SoundPlayerPort } from './sound-player';
import { favourites } from './use-favourites';

/** What presenting a provider's ticket led to; see docs/external-sign-in.md. */
export type ExternalOutcome =
  | { readonly kind: 'in' }
  | { readonly kind: 'needs'; readonly needs: ExternalNeed }
  | { readonly kind: 'twoFactorRequired'; readonly challengeToken: string };

interface SessionValue {
  readonly api: ApiClient;
  readonly signedIn: boolean;
  readonly loading: boolean;
  /**
   * Signed out without anybody here signing out: ended from another device, by
   * a new password, or by time. The sign-in page says so once.
   */
  readonly ended: boolean;
  signIn(
    email: string,
    password: string,
  ): Promise<{ twoFactorRequired: true; challengeToken: string } | { twoFactorRequired: false }>;
  completeTwoFactor(challengeToken: string, code: string): Promise<void>;
  /** The last step of signing in with Google, Apple or Facebook. */
  completeExternal(input: {
    ticket: string;
    verifier: string;
    email?: string;
    inviteCode?: string;
  }): Promise<ExternalOutcome>;
  signOut(): Promise<void>;
  /**
   * A token good for right now, refreshing first if it is close to expiry.
   *
   * Exposed for the WebSocket, which authenticates on connect and cannot go
   * through the REST client's own retry hook. Routed through the same
   * `TokenStore` so a socket reconnect during a refresh does not start a second
   * one — refresh tokens rotate, and two in flight means one gets rejected.
   */
  accessToken(): Promise<string | null>;
  /** Everything the settings screen shows, refreshed on demand. */
  readonly preferences: NotificationSettingsDto | null;
  refreshPreferences(): Promise<void>;
  /**
   * A trade this phone has no push to hear about: sounded here, once per
   * occurrence, with the trader's settings. Does nothing where push works.
   */
  tradeSound(eventId: string, category: NotificationCategory): void;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Holds the session, the API client, and the one handler that turns events into
 * sounds.
 *
 * ## Why the event handler lives here and not in a screen
 *
 * Because screens unmount. A trader who switches from positions to the chart
 * while an order fills must still hear it, and the memory of which events have
 * been handled must survive every navigation — otherwise moving between tabs
 * re-arms every duplicate.
 */
export function SessionProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ended, setEnded] = useState(false);
  const [preferences, setPreferences] = useState<NotificationSettingsDto | null>(null);

  const soundsRef = useRef<SoundPlayerPort>(silentPlayer);
  const eventsRef = useRef<TradingEventHandler>(new TradingEventHandler(silentPlayer));
  const appActiveRef = useRef(AppState.currentState === 'active');

  /** Whoever was here has gone: nothing of theirs is left for the next person. */
  const leave = useCallback(async () => {
    setPreferences(null);
    setSignedIn(false);
    // A memory of the last person's fills would swallow the next one's sounds.
    eventsRef.current.reset();
    await rememberedAccount(secureStore).forget();
  }, []);

  const tokens = useMemo<TokenStore>(
    () =>
      tokenStore(
        async (refreshToken) => {
          const { ok, status, answer } = await ask('/auth/refresh', { refreshToken });
          if (ok) return toTokens((answer as { data: AuthTokenResponse }).data);
          throw saysSessionIsOver(answer)
            ? new SessionOver()
            : new Error(`refresh failed: ${status}`);
        },
        () => {
          setEnded(true);
          void leave();
        },
      ),
    [leave],
  );

  const farewell = useMemo(
    () =>
      new Farewell(secureStore, async (refreshToken) => {
        const { status } = await ask('/auth/logout', { refreshToken });
        // Refused is as good as done: there is no such session to end.
        if (status >= 500 || status === 429) throw new Error(`sign-out failed: ${status}`);
      }),
    [],
  );

  const api = useMemo(() => createApi(tokens), [tokens]);

  /** Whether this phone has a push token; if not, frames carry the sounds. */
  const pushActiveRef = useRef(false);
  /** Registers this installation and uploads the push token, if permitted. */
  const registerDevice = useCallback(async () => {
    const installationId = await installationIdentifier();
    const pushToken = await requestPushToken();
    pushActiveRef.current = pushToken !== null;
    try {
      await api.post(
        '/devices',
        {
          platform: platformOf(),
          installationId,
          pushToken,
          appVersion: Application.nativeApplicationVersion,
          model: null,
          osVersion: null,
          locale: Localization.getLocales()[0]?.languageTag ?? null,
        },
        { idempotencyKey: `device:${installationId}:${Date.now()}` },
      );
    } catch {
      // A device that could not be registered must not stop a trader trading.
      // The next launch tries again.
    }
  }, [api]);

  const refreshPreferences = useCallback(async () => {
    try {
      const next = await api.get<NotificationSettingsDto>('/notifications/preferences');
      setPreferences(next);
      eventsRef.current.setPreferences({
        soundEnabled: next.soundEnabled,
        soundVolume: next.soundVolume,
        perCategory: Object.fromEntries(next.categories.map((row) => [row.category, row.sound])),
      });
    } catch {
      // Keep whatever we had. Defaults are permissive, so the failure mode is
      // hearing a sound the trader had muted — annoying, not dangerous.
    }
  }, [api]);

  useEffect(() => {
    let cancelled = false;

    // What is held, not what can be renewed: a phone opened with no signal is
    // still its owner's, and shows what it can until there is one. Before the
    // sounds are loaded, which is no reason to keep somebody at a blank screen.
    // A keychain that cannot be read is nobody signed in, not a wait without end.
    const holding = tokens.load().catch(() => null);
    void holding.then((held) => {
      if (cancelled) return;
      setSignedIn(held !== null);
      setLoading(false);
    });
    void farewell.settle();

    void (async () => {
      installForegroundHandler();
      await configureChannels();
      try {
        soundsRef.current = await ExpoSoundPlayer.create();
      } catch {
        // Audio failed to initialise — a simulator without an audio device, or
        // a permission the OS declined. Silence beats crashing on launch.
        soundsRef.current = silentPlayer;
      }
      eventsRef.current = new TradingEventHandler(soundsRef.current);

      if ((await holding) !== null && !cancelled) {
        await registerDevice();
        await refreshPreferences();
      }
    })();

    const appStateSubscription = AppState.addEventListener('change', (state: AppStateStatus) => {
      appActiveRef.current = state === 'active';
    });

    /**
     * A push that arrived while the app was open.
     *
     * The OS was told not to play a sound for it (see `notifications.ts`); this
     * decides, after deduplicating against a tap on the same notification.
     *
     * Not against the socket frame for the same fill, which usually arrives
     * first: the frame refreshes the screens (`LiveProvider`) and carries no
     * word from the server on whether this notice should sound, so letting it
     * claim the event would drop the push that does.
     */
    const received = Notifications.addNotificationReceivedListener((notification) => {
      const event = toTradingEvent(notification.request.content.data, 'push-foreground');
      if (event !== null) eventsRef.current.handle(event, appActiveRef.current);
    });

    const responded = Notifications.addNotificationResponseReceivedListener((response) => {
      const event = toTradingEvent(response.notification.request.content.data, 'push-tapped');
      if (event !== null) eventsRef.current.handle(event, true);
    });

    return () => {
      cancelled = true;
      appStateSubscription.remove();
      received.remove();
      responded.remove();
      soundsRef.current.dispose();
    };
  }, [tokens, farewell, registerDevice, refreshPreferences]);

  /** The session is this phone's from here on. */
  const enter = useCallback(
    async (answer: AuthTokenResponse) => {
      await tokens.save(toTokens(answer));
      setEnded(false);
      setSignedIn(true);
      // Not waited for. Asking for leave to send notices puts up a question of
      // the phone's own, and nobody is kept at the door until they answer it.
      void registerDevice().then(refreshPreferences);
    },
    [tokens, registerDevice, refreshPreferences],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      /**
       * The installation goes with the credentials.
       *
       * It is what binds this session to this handset, so that revoking the
       * device — by its owner, or by staff when it is lost — ends the session
       * too. Without it the phone keeps its access after being "removed", which
       * is the state the platform was in until this was added.
       *
       * Read from the OS, so it is available before there is any session to
       * read it with.
       */
      const installationId = await installationIdentifier();
      const result = await api.post<SignInResponse>(
        '/auth/login',
        { email, password, installationId },
        { idempotencyKey: `login:${email}:${Date.now()}` },
      );
      // The challenge goes back to the screen that asked. It used to be
      // dropped here and the screen stored the literal 'pending' in its place,
      // so the second step presented a challenge the server had never issued.
      if (isTwoFactorChallenge(result)) {
        return { twoFactorRequired: true as const, challengeToken: result.challengeToken };
      }

      await enter(result);
      return { twoFactorRequired: false as const };
    },
    [api, enter],
  );

  const completeTwoFactor = useCallback(
    async (challengeToken: string, code: string) => {
      // The half that issues the session carries the installation, or a phone
      // with two-factor on would end up with a session belonging to no device.
      // `/auth/login/2fa` with `challengeToken` — the route and field the API
      // serves. This posted `challengeId` to `/auth/2fa/verify`, which has
      // never existed; `client-routes.test.ts` now checks every path a client
      // calls against the API's own route table.
      const installationId = await installationIdentifier();
      const result = await api.post<AuthTokenResponse>(
        '/auth/login/2fa',
        { challengeToken, code: code.trim(), installationId },
        { idempotencyKey: `2fa:${challengeToken.slice(0, 16)}:${Date.now()}` },
      );
      await enter(result);
    },
    [api, enter],
  );

  const completeExternal = useCallback(
    async (input: {
      ticket: string;
      verifier: string;
      email?: string;
      inviteCode?: string;
    }): Promise<ExternalOutcome> => {
      const result = await api.post<ExternalSignInResponse>(
        '/auth/external/complete',
        { ...input, installationId: await installationIdentifier() },
        { idempotencyKey: `external:${input.ticket.slice(0, 16)}:${Date.now()}` },
      );
      if (isExternalNeeds(result)) return { kind: 'needs', needs: result.needs };
      if (isTwoFactorChallenge(result)) {
        return { kind: 'twoFactorRequired', challengeToken: result.challengeToken };
      }
      await enter(result);
      return { kind: 'in' };
    },
    [api, enter],
  );

  const accessToken = useCallback(async () => {
    const current = await tokens.current();
    return current?.accessToken ?? null;
  }, [tokens]);

  const signOut = useCallback(async () => {
    const held = await tokens.load();
    // The server is told on its own time: a phone with no signal signs out too.
    if (held !== null) void farewell.say(held.refreshToken);
    await tokens.clear();
    setEnded(false);
    await favourites.forget();
    await leave();
  }, [tokens, farewell, leave]);

  const tradeSound = useCallback((eventId: string, category: NotificationCategory) => {
    if (pushActiveRef.current) return;
    eventsRef.current.handle(
      { eventId, category, accountId: null, playSound: true, source: 'socket' },
      appActiveRef.current,
    );
  }, []);

  const value = useMemo<SessionValue>(
    () => ({
      api,
      signedIn,
      loading,
      ended,
      signIn,
      completeTwoFactor,
      completeExternal,
      signOut,
      accessToken,
      preferences,
      refreshPreferences,
      tradeSound,
    }),
    [
      api,
      signedIn,
      loading,
      ended,
      signIn,
      completeTwoFactor,
      completeExternal,
      signOut,
      accessToken,
      preferences,
      refreshPreferences,
      tradeSound,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (value === null) throw new Error('useSession must be used inside a SessionProvider');
  return value;
}

async function installationIdentifier(): Promise<string> {
  /**
   * A per-installation id that survives token rotation and app updates.
   *
   * On Android `getAndroidId()` is stable per app signing key and per device.
   * On iOS `getIosIdForVendorAsync()` is stable while any app from this vendor
   * is installed. Both change on reinstall, which is correct: a reinstall is a
   * new installation, and the old device row's token is dead anyway.
   */
  const ios = await Application.getIosIdForVendorAsync().catch(() => null);
  if (ios !== null) return ios;
  try {
    return Application.getAndroidId() ?? 'unknown-installation';
  } catch {
    // The browser preview has neither; a phone always has one of the two.
    return 'unknown-installation';
  }
}
