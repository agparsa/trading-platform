# The mobile app

`apps/mobile`. Expo SDK 57, React Native 0.86, React 19.2, expo-router.

## What has and has not happened

**Android builds.** `pnpm --filter @tp/mobile build:android` produces a signed,
installable 19.7 MiB APK with the JavaScript bundle embedded, so it runs without
a Metro server. It targets SDK 36, ships arm64 only by default, and points at
whatever `expo.extra.apiBaseUrl` says.

**iOS has not been built.** It needs macOS and Xcode. Nothing else here can
produce one — not this repository, not a Linux machine, not EAS without an
Apple developer account.

**A test APK was handed out on 19 October**, built from `e86b821` without a
Firebase config (so without push), with a test checklist. **One screen has been
seen on a phone:** sign-in, failing with "Could not reach the server". The
client was sending every request to the site's root instead of `/api/v1`; a
second APK, from `f5e5d0f` on 29 October, fixes that and shows the cause of a
failure rather than one sentence for all of them. Nothing past sign-in has been
seen yet.

**Every screen has now been opened — in a browser, not on a phone (19
November).** `pnpm preview:mobile` exports the app for the web (react-native-web
renders the same components), runs it against a local API, signs a fresh trader
in, presses every tab, opens the register form, opens the order ticket, and
photographs each screen at a phone's size. The first run found that **every
request after sign-in went out with no token**: the REST client's token cache
started empty and only a `TOKEN_EXPIRED` answer refreshed it, while a missing
token gets `UNAUTHENTICATED`, which nothing retries — so on a phone, signing in
would have led to screens of "could not load". Fixed in `token-store.ts`
(`peek`), with a test. What the browser cannot show: push, haptics, sounds, the
keychain, the camera, and native layout details; `secure-store.web.ts` and
`chart-frame.web.tsx` are the preview's stand-ins.

**English only (since 19 November), Persian kept.** Every sentence is in
`src/lib/messages.ts` in both languages (a test holds the two to the same keys
and placeholders, and Persian to Latin digits, as on the web), but `OFFERED` in
`src/lib/i18n.tsx` lists English alone, so no screen offers a choice. When
Persian is offered again it lays the whole tree out right to left with Yoga's
`direction: 'rtl'`, and server refusals are shown by their code in the
reader's language with the server's own specifics after it.

**Five tabs (19 November):** Quotes, Chart, Trade (the account's figures over
positions and orders), History, and More, which leads to everything else (below,
2.1.0). Eight tabs left each one an unreadable label.

**Nothing past the sign-in screen has been verified on a device.** Compiling
and running are different claims. What is verified is that it typechecks under the same strict
configuration as the rest of the repository, that it lints, that the logic
which does not need a device is covered by tests, and that the package Android
produces is complete and correctly signed. Layout, navigation, whether a push
actually arrives, whether the sounds are audible — none of that is verified, and
§46.22 says not to call it complete.

## What building it found

Three things no amount of typechecking would have caught.

**Resource shrinking silently deleted two notification sounds.** R8's shrinker
removes resources it cannot see referenced from code, and a notification
channel's sound is referenced by _name at runtime_ — never from Java or Kotlin.
A build shipped six of its eight sounds; `take_profit` and `risk_warning` were
gone. A channel naming a resource that is not there is delivered **silently** on
Android 8 and later, so the failure would have been a take-profit that fired
without a sound and nobody able to say why. Shrinking is now off, and the build
script fails if either resource of any sound is missing.

Code minification stays on: 48 MB of dex becomes 17 MB, and it carries no such
risk because the RN and Expo consumer proguard rules exist for exactly it.

**The sounds are bundled twice, and both are needed.** `res/raw/trade_opened`
comes from the `expo-notifications` config plugin and is what a notification
channel resolves; `res/raw/assets_sounds_trade_opened` comes from Metro's asset
pipeline and is what the in-app player's `require()` resolves. Neither can serve
the other's caller.

**Native libraries were stored uncompressed.** That is the Expo default —
faster installs, much larger downloads — and 19.5 MB of `.so` files was most of
a 31 MiB package. `useLegacyPackaging: true` compresses them and the APK became
19.7 MiB.

## Building it

```bash
pnpm --filter @tp/mobile build:android          # arm64, for a phone
ABIS=arm64-v8a,x86_64 pnpm --filter @tp/mobile build:android   # plus an emulator
```

The script needs an Android SDK at `ANDROID_HOME` (platform 36, build-tools 36,
cmake); the NDK installs itself on first build because Gradle names the version
it wants. It then generates `android/`, tunes Gradle for the machine it is on,
builds, and verifies the result.

The tuning is in the script rather than in `android/gradle.properties` because
that directory is generated and git-ignored — anything written there by hand is
lost on the next prebuild, which is how build knowledge normally evaporates.
Product decisions live in `app.json` under `expo-build-properties`, where
prebuild picks them up.

Gradle's heap is a third of the machine, capped. The first hand-run of this
build gave the JVM 4 GB on a 7 GB box with parallel execution on; the daemon was
OOM-killed mid-C++-compile, and the error Gradle reports for that — "daemon
disappeared unexpectedly" — says nothing about memory.

Push needs the firm's Firebase client config at build time —
`GOOGLE_SERVICES_JSON=/path/to/google-services.json pnpm --filter @tp/mobile
build:android`, or a `google-services.json` beside `app.json` in `apps/mobile/` (git-ignored).
Without it the build succeeds, warns, and produces an app that works and can
never receive a notification; see notifications.md, "The Android app's half".

The APK is signed with the React Native template's **debug keystore**, which is
public. It installs and runs; it is not a store build. A release to Play needs
an upload key that only its owner should ever hold.

Every APK handed out so far (0.2.0, 0.3.0, 0.4.0) carries that key —
certificate SHA-256 `fac61745…033b9c` — which is why each installs over the
last. Two consequences. Anyone can sign an APK with the same public key, so a
file passed around outside this channel could pose as an update; and moving to
a private key later means one uninstall-and-reinstall for every phone, because
Android refuses an update signed by a different key. Do that move before the
app goes beyond testers, not after.

**Building it in a fresh container (0.4.0, 21 November).** The Android SDK is
not preinstalled: `commandlinetools-linux` into `/opt/android-sdk`, then
`sdkmanager "platform-tools" "build-tools;36.0.0" "platforms;android-36"`
(Gradle fetches the NDK and CMake itself). On a 7 GiB, two-core machine the
all-architecture build was killed for memory; build what is shipped —
`./gradlew assembleRelease --max-workers=2 -PreactNativeArchitectures=arm64-v8a`.

### iOS

```bash
cd apps/mobile
npx expo prebuild --platform ios
npx expo run:ios          # needs macOS and Xcode
```

Push on iOS additionally needs a `.p8` key from an Apple developer account — see
[notifications.md](notifications.md) for what the server does with it.

## Getting it onto a device

Push notifications do not work in Expo Go — Expo removed them from it in SDK 53
— so a development build is required from the start, not eventually:

```bash
cd apps/mobile
npx expo prebuild            # generates ios/ and android/
npx expo run:ios             # needs macOS and Xcode
npx expo run:android         # needs the Android SDK
```

`expo.extra.apiBaseUrl` must be set in `app.json` before the app will start; it
throws rather than falling back to localhost, because a client that silently
points at the wrong host looks like a network problem to everyone who has to
debug it.

### Handing out a version

Since 22 December the app is downloaded from the platform's own site, out of a folder
on the server that a deploy does not touch: `/opt/trading-platform-downloads/`, served
at `/download/` by the panel's nginx. Every APK there has its version in its name, so
a name never changes its bytes. The file beside them says which is the latest:

```json
{ "versionCode": 43, "file": "GoTrade-2.1.0.apk", "notes": "What changed, in a sentence or two." }
```

`latest.json`, written after the APK is in place. The app asks for it once a launch
(`use-app-update.ts`), and when its `versionCode` is higher than its own says so in a
sheet, once for that version, and on More until it is installed. It names a file and
never an address: the address is built from the one the app already talks to, so the
file cannot send anybody to a copy of the app from somewhere else. Versions before
2.1.0 do not ask.

## The shape of it

```
src/lib/         everything that can be decided without a device
src/components/  the handful of pieces every screen needs
src/app/         expo-router file routes
assets/sounds/   the notification sounds, one per `TradingSound`
```

The split is deliberate. `src/lib` holds no React and imports `react-native`
only where it must (`direction.ts`), so it can be tested in the repository's
existing Vitest setup. Anything that would need a renderer lives in
`src/components` or `src/app` and is checked by the compiler rather than by a
test.

## The two routes an event takes in

A fill is heard through push: a notification received in the foreground, or one
the trader taps from the lock screen. Both carry the same `eventId`, both go
through `TradingEventHandler`, and the first one wins.

This section used to name a third route — the WebSocket frame for the same fill
— and `TradingEventHandler` typed a `'socket'` source for it. No frame was ever
handed to it. It is not now either, deliberately: a frame carries no word from
the server on whether this notice should sound, and a frame that claimed the
event first would turn the push that does carry that decision into a
"duplicate". The socket keeps its own `SeenEvents`, for its own duplicates, and
its frames refresh the screens instead (below).

A phone with no push has no other word, so there the frame does sound, and so
does a price alert: `AlertWatch` asks the server whether a waiting alert went off
when a price it can see reaches the level, and says so once (2.1.0, below).

`SeenEvents` is a bounded, insertion-ordered set of the last 500 event ids. It
is bounded because an unbounded one is a leak in the session of every trader who
leaves the app open all day, and it counts rather than using a timestamp cutoff
because a device with a drifted clock would either forget everything or remember
nothing.

## Why the app makes no sound in the background

Because the operating system already did, from the push payload. An app that
also played one on waking would make a trader with the app behind their browser
hear every fill twice — and that looks exactly like a duplicate-event failure
when it is not one.

Three things enforce it, in three places, and all three are needed:

- `setNotificationHandler` returns `shouldPlaySound: false`, so the OS does not
  sound a notification that arrives while the app is open;
- `decideSound` returns nothing when the app is not active;
- a tapped notification is treated as inactive, because the OS sounded it when
  it arrived.

## Android channels

Created at startup, before any token is registered: one per notification
category, each carrying that category's sound, and a soundless `quiet` one. From
Android 8 a notification naming a channel the app has not created is delivered
**silently** — no sound, no heads-up, no complaint — which is the quietest
possible failure for a margin call. And a channel's sound is the notification's
sound: the message cannot choose one. So the worker names the category's
channel on every push, or `quiet` when that category's sound is off; the table
both read is `ANDROID_CHANNEL_FOR_CATEGORY`, and [sounds.md](sounds.md) has what
went wrong before it existed.

## The push token

`getDevicePushTokenAsync()`, not `getExpoPushTokenAsync()`. This platform sends
through its own FCM and APNs credentials rather than Expo's push service, and
the two functions return different things: an FCM registration token on Android
and a raw APNs token on iOS. That difference is why the server routes by
platform — see [notifications.md](notifications.md).

Permission refused returns `null` rather than throwing. A trader who declines
notifications must still be able to trade.

## The session

Tokens live in `expo-secure-store` — the iOS Keychain and Android's
EncryptedSharedPreferences — with `AFTER_FIRST_UNLOCK`, which is the weakest
setting that still lets a background push read the token to fetch what it refers
to. Never `AsyncStorage`, which is a plaintext file readable by anything with
access to the app's sandbox, including a backup of it.

The account the trader chose is kept there too, under its own key
(`remembered-account.ts`), so it survives a relaunch. It is read back as a
request, not an answer: the account list the server returns still decides, and
an id that is no longer in it falls back to the first account. A keychain that
fails reads as nothing remembered rather than stopping the app, and sign-out
forgets it with the tokens.

`TokenStore.current()` refreshes 30 seconds before expiry and deduplicates
concurrent refreshes. The second part matters more than it looks: refresh tokens
rotate, so five screens mounting at once without the in-flight guard means four
of them present a token the server has already invalidated — which reads as
replay and signs the trader out during the moment they most wanted to be signed
in. There is a test for exactly that.

Four things were added on 23 December, two of them repairs:

- **Only the server's own answer ends a session.** A refresh that failed for any
  reason used to clear the tokens, so a phone that lost its signal at the wrong
  moment was signed out. `saysSessionIsOver` names the answers that mean it; a
  timeout, a 500 or no network at all keep the session, and the next request
  tries again.
- **The live prices outlive the access token.** The socket was opened once, with
  the token of that moment, which lasts fifteen minutes. After it the server
  stopped sending the account's own frames and the phone went on showing the
  last ones: equity and floating profit that no longer moved, with nothing on
  screen to say so. `RealtimeClient` now asks for the token at every connection,
  connects afresh when the server says it expired, and does the same when the app
  comes back after twenty seconds away.
- **Signing out is told to the server** (`farewell.ts`), then or at the next
  launch when there was no signal, so the session is not left open there. Every
  screen that needs a session goes with it (`Stack.Protected`); each used to be
  left to navigate away for itself, and one did not.
- **The app can lock itself** (Security, off until asked for): the phone's own
  fingerprint, face or PIN, on opening and after a minute away
  (`app-lock.tsx`, `lock-rule.ts`). It hides the app from somebody holding an
  unlocked phone. It is not a second factor and does not replace one.

## The sounds

Generated by `apps/mobile/scripts/generate-sounds.py`, committed as files rather than
synthesised at build time. They are placeholders in quality, not in function:
each is a different interval, envelope and direction, so an opening is
distinguishable from a stop loss without looking. Replace them with recorded
assets when there is a designer; the contract they satisfy is in
[sounds.md](sounds.md).

## Prices come from the socket, not a poll

The repository has a lint rule that forbids `setInterval` — "polling is not a
substitute for the realtime architecture" — and it is right. A refetch every two
seconds costs the same whether or not anything moved, and arrives late by up to
the interval on the one tick that mattered.

One `RealtimeClient` for the whole app, opened by `LiveProvider` above the tabs
when someone is signed in and closed when they sign out. It subscribes to
quotes, orders, positions, account and P&L, and every frame it is sent is used
(`src/lib/live-book.ts`):

| Frame                                       | What the app does with it                                    |
| ------------------------------------------- | ------------------------------------------------------------ |
| `quotes.updated`                            | the market tab's prices                                      |
| `account.updated`                           | laid over the home screen's snapshot, unless it is older     |
| `pnl.updated`                               | laid over the positions tab's rows, by position id           |
| `order.*`, `position.*`                     | the lists they change are refetched — once per event         |
| any frame after a reconnect, or a `seq` gap | every list is refetched: whatever happened meanwhile is lost |

Until this, the socket was opened by the market tab, subscribed to the private
channels, and discarded every frame but quotes. The home screen's equity, the
positions tab's P&L and the orders tab were fetched once and then only when
pulled: an order that filled stayed "working" until the trader dragged the list,
while the server valued the account on every tick for a socket that threw the
answer away. The re-snapshot on reconnect this section described was a handler
that did nothing.

A refetch per event is not the polling the lint rule forbids. It costs nothing
while nothing happens, and it happens at the moment something did.

`account.updated` carries every figure the valuation computes and not the
realised P&L, which is read from the ledger per request. So the frame's figures
win, the snapshot's realised ones stay, and a close — which changes them — makes
the account stale and brings a refetch.

`seq` and `eventId` are two different checks and both are needed. `seq` counts
every frame the server _sent_, duplicates included, so it is noted **before** the
duplicate check — discarding a duplicate first would manufacture a gap and force
a pointless re-snapshot.

## The order ticket

Nothing on it is computed on the device. `POST /orders/preview` runs the same
`requiredMargin`, `notionalValue` and `commissionForLeg` the order itself will
run, so the estimate a trader sizes from is the figure they will be charged. The
alternative — reimplementing money arithmetic in JavaScript floats on three
clients — drifts from the engine and from itself.

The preview's risk answer is explicitly an estimate. It runs outside the account
lock, because a preview that held one would serialise every keystroke in every
order ticket against real order flow. The real decision is still made under the
lock inside the transaction, so two tickets that both preview as fine can still
not both fill. That is correct rather than a defect, and the field is named
`wouldBeAccepted` for that reason.

Two presses, always. Review, then place — §43, and placing a trade is the most
dangerous thing in the app. The confirmation shows the **snapped** volume and
the crossed price, because those are what will actually happen and they are not
always what was typed.

A trailing distance can be asked for with the order, as on the terminal: the
position opens already trailing, anchored on the exit price at the fill. The
field is hidden when the firm has switched `trailing_stop` off, and shown when
the flags are unknown — the server refuses a trail the firm does not allow,
whatever the phone shows. The request body is built by `lib/order-request.ts`,
out of the screen so it can be tested: a field the trader filled in that never
reaches the wire is the defect the API's own order routes had with this very
field. The positions list names the trail, including the stretch before the
ratchet has placed its first stop, when the row would otherwise read as
unprotected.

**Resting orders are placed from the same ticket.** Market, Limit, Stop and
Stop-limit (the last hidden when the firm switched `stop_limit` off) — a
resting order goes to `POST /orders/pending` with its price, a stop-limit with
its stop as well, and "until cancelled" or "today only". The preview stays the
market's and says so ("At today's market"); its margin verdict does not stop a
resting order, which holds no margin and is checked when it fires, and its
violations are prefixed "If it filled at today's price". Which side of the
market a price belongs on is not re-implemented on the phone: the server's
refusal arrives in its own words. The body is built by
`restingOrderRequest` in `lib/order-request.ts`, tested like the market one —
including that a stop price never reaches the API on anything but a
stop-limit.

**"Close (n)".** With two or more positions open, each row can be ticked; the
bar then reads "2 of 5 selected" and its button "Close (2)", which sends the
same `POST /positions/close-all` with `positionIds` — the command the
terminal's selection sends, one intent and a per-position report. A ticked
position that closes elsewhere (its stop, the terminal) drops out of the count
before the question is asked, so the number confirmed is the number still open.
Nothing ticked, the button is "Close all" as before. The selection helpers and
the request body are in `lib/close-all.ts`, tested.

What the phone does not have that the terminal does: levels entered as a
distance, points, money or percent (it takes prices), and the filter/export on
positions.

### Stop and target in points (0.7.0)

The ticket's stop and target can be typed as prices or as whole points from the
price the order opens at — the preview's ask or bid for a market order, the
order's own price for one that waits. Points are turned into a price with
`@tp/trading-core`'s `priceAtPoints` (`lib/level-points.ts`), and the price used
is shown under the field. They are resolved when the points, the side or the
order's price change, not on every quote — re-resolving per tick would change
the request per tick and turn the preview into a poll. What is sent is a price;
the server checks it as it checks every level.

## Guessing an API shape is how a screen lies

Half the screens were written against field names I assumed. Checking them
against the services found five that did not exist:

| Screen assumed                    | Server actually returns                     |
| --------------------------------- | ------------------------------------------- |
| `position.unrealisedPnl`          | nothing — the list had no mark at all       |
| `trade.openedAt` / `closedAt`     | `entryTime` / `exitTime`                    |
| `instrument.displayName`          | `description`                               |
| `account.equity`, `freeMargin`, … | a different endpoint, `/accounts/:id/state` |

None would have failed to compile — they would have rendered `undefined`,
`NaN`, or `Invalid Date` on a screen that has never been opened. On a positions
list that is a trader looking at a blank where their profit should be.

The first one was not a client mistake. `GET /positions` genuinely had no
floating P&L, so the server was changed rather than the screen: the mark now
comes from `AccountStateService.valuate`, the same source the risk engine and
the account screen already use. Computing it on the device would have been money
arithmetic in floating point on three platforms.

A missing mark is `null` and renders as an em-dash, never `0`. A trader cannot
tell a genuine flat from a missing price, and one of those is a reason to act.

## The chart

`lightweight-charts` in a WebView, fed through `@tp/chart-core` — the same
renderer and the same datafeed boundary as the web terminal. See
[charting.md](charting.md) for why, and for what `scriptSafeJson` is protecting
against.

From 0.6.0 the chart draws the selected account's open positions on the
instrument shown: the entry (with the server's current P&L), the stop in red and
the target in blue, both 2px and dashed (`lib/chart-levels.ts`, injected as
`__setLevels`). The list is the Positions tab's own `/positions` read, refetched
when a frame says it changed; at first nothing on the chart could be dragged —
levels were changed from the position's row. The lines are draggable now: see
1.12.0 below. The price scale stretches to include every level
(0.7.1), so a stop or target off the visible range is still on screen; the web
build's frame draws the same lines.

## What the app can do now (2.1.0)

The owner asked for a more complete app. Until 23 December a trader with only a
phone could trade and look back a little, and had to go to the web for the rest.

**More is a page of ways on.** Six tiles: Wallet, Performance, Price alerts, Order
history, Account, Notifications. A tile says what there is to say of it now — the
wallet's balance, how many alerts are waiting, how many notices are new — and
otherwise what is behind it. Profile, Security and Settings are under them. A tile
whose figure could not be read still leads somewhere.

**Wallet** (`(tabs)/wallet.tsx`, `wallet-sheets.tsx`). The balance on the stage and
three things to do with it. A deposit moves nothing: the answer is what to send and
the reference to send it with, which can be copied and found again until the
transfer arrives. A withdrawal says that it leaves the wallet the moment it is asked
for, and its button carries the sum. Money moves only to and from live accounts.
Amounts are compared as decimals (`wallet-rules.ts`), the limits are the server's
own terms, and the server decides again.

**Price alerts** (`(tabs)/alerts.tsx`). Which way the price has to go is worked out
from where it is, not asked: a "rises to" set below the price would go off as it was
saved. The page says which alert the price is nearest to. When one goes off with the
app open, `AlertWatch` shows a card and plays the category's sound. It decides
nothing itself: seeing the level reached is a reason to ask the server, with the
platform's own rule (`priceAlertTriggered`), and what the server says is what is
shown. With the app closed a notice still needs push, and push needs the firm's
Firebase config, which no build has had yet.

**Performance** (`(tabs)/performance.tsx`). The account's equity at the end of each
trading day over a week, a month or three, with the deepest fall on the way; a thumb
on the line reads the day under it. Under it the journal: the month as a calendar, a
day's trades when it is pressed, the result by instrument and by month, and a typical
trade. The sums are `trade-results.ts`, which moved from the web to
`@tp/trading-core` so that both journals are one.

**Order history** (`(tabs)/order-log.tsx`). Every order and what became of it, with
its trail when pressed: each step, its time, its facts as they were written, and the
reason when there was one.

**An instrument's own page** (`instrument/[symbol].tsx`), from the sheet a quote
opens: what a lot is, what a step is worth, the margin this account is held to, its
commission, the overnight charge each way, and when the market is open. The figures
come from `contract-terms.ts` in `@tp/trading-core`, which is also the web's
instruments page.

**Favourites.** A star in a quote's sheet, and a list of the marked ones first among
the families. Kept on the phone (`favourites.ts`) and forgotten at sign-out.

**The app says when there is a newer one** (above, "Handing out a version"). It comes
from no store, so nothing else would.

**Figures can be typed in Persian or Arabic digits**, which is what a phone set to
those languages offers first. Every figure field turns them into plain ones as they
are typed (`typed-number.ts`); `1,000` is left as it is, because nobody can say
whether it is a thousand or one.

**A stop moved back is moved back.** The phone made the key of a change of levels from
the levels themselves, so moving a stop to where it had been earlier that day was
answered with the first move's "done": the app showed the old level, and the stop
stayed at the new one. Every version before this one does it. Orders and closes had
the opposite fault, a new key at every press, which made pressing again after a lost
answer a second order. Both take their keys from `Asking` now
([order-lifecycle.md](order-lifecycle.md#the-clients-half-one-key-for-one-asking)),
and when no answer comes the app says that it may have gone through and that pressing
again is safe.

`messages.test.ts` now fails when a message is in the dictionaries and no screen
shows it. Thirty-four were, left behind by one redesign after another.

## The stage and the sheet (2.0.0)

Asked for: a complete update of the Android app's design — animations, buttons,
boxes, colours and sizes (22 Dec 2026). Every screen was drawn again. No request
to the server changed, and neither did any rule about when an order is sent.

**What it is now.** Every screen opens on the ink the mark is drawn on, with its
name, the account it acts on, and the one live figure it is for. A sheet of the
page's colour lies over it and holds the work. Lists are the sheet itself, ruled
edge to edge; settings and forms are boxes on it. The dock is a piece of the
same ink, and lists run under it (`useDockSpace` is what they leave clear).

| Screen         | On the stage                                                                             |
| -------------- | ---------------------------------------------------------------------------------------- |
| Quotes         | The day's movers, each with its line, furthest first                                     |
| Chart          | The price, its digits rolling; the account's floating result                             |
| Trade, Account | Equity, and the margin level on the ring with the account's own call and stop-out marked |
| History        | The period's net result, the line it drew, the share of trades won                       |
| More, Profile  | Who it is; on Profile, how many of the account's protections are on                      |
| Ticket         | Sell and Buy                                                                             |

**Three shapes, all from the mark** (`lib/shapes.ts`, tested):

- `Ring`: the G's arc, filled as a gauge. The figure is always written with it.
- `SidePair`: Sell and Buy meet on the lean of the mark's arrow, the spread on
  the seam. Both halves are the same size.
- `StageArc`: the same arc, faint, on stages that carry no ring.

**Motion**, all of it off with reduce-motion:

- `RollingFigure`: digits that changed roll, up for a rise and down for a fall.
  Only the server's two figures are drawn; nothing is counted through between.
- `usePress` and `PressLight`: a filled control gives, and light spreads from
  the point that was touched.
- The dock's block stretches as it travels; the ring sweeps; History's line and
  the sign-in mark draw themselves once.
- `BottomSheet`: springs up, and is pulled down or pressed away.

**Questions moved to one place.** Closing a position, closing part of one,
closing many, changing levels, changing or cancelling an order, and confirming a
new order are each asked on a sheet over the list. They had opened inside the
row and pushed the list down. The words, the idempotency keys and the rule that
nothing is sent before the second press are the same.

**The ticket's button is always in view.** It was under the fold on most phones.
What stands in its way is written above it.

**A position with both levels shows the way between them** (`lib/level-track.ts`,
tested): where it opened and where the price is, from the stop to the target.

**Fields stay above the keyboard** on the ticket, on sheets and on sign-in
(`KeyboardAvoidingView`, which measures the overlap). Not checked on a phone.

Seen in the browser preview at 412×839 and 360×640, light and dark. Not seen on
a phone.

## One size of control (1.12.2)

Chips, round tools, segments, tiles and buttons take their height from
`theme.control` and their corner from `theme.radius`; the 30s, 38s, 40s and 46s
that had grown between the steps are gone. See uiux.md §4i.

## Sharing a closed trade as a card (1.12.1)

Each trade in History has a share button. It opens the same card the web draws
(uiux.md §4h) and hands the picture to Android's share sheet
(`components/share-card.tsx`; `react-native-view-shot` takes the picture,
`expo-sharing` opens the sheet). The button waits for the bars and the
instrument, so a half-drawn card cannot be shared. A trade whose bars cannot be
read is shared without its line. The figures and words come from the same
functions as the web's.

## The web terminal's look, on the phone (1.12.0)

Asked for: the Android app like the web version, every screen, with the focus on
a beautiful and distinctive interface (18–19 Dec 2026).

- **One palette with the web.** `lib/theme.ts` carries the web's tokens: the day
  desk (white panels on `#EEF1F6`, ink `#131722`, signal `#1F4FD4`) and
  TradingView's night (`#0C0E15` page, `#151924` panels, signal `#4C8DFF`). Buy
  and profit are the same green, sell red, caution amber. Text on a filled
  buy, sell or signal surface is the page's ink at night and white by day. A
  phone with no stored choice opens on the day desk, as the web does; Settings
  still offers System, Dark and Light.
- **Type.** Inter for words and Barlow Semi Condensed, with tabular digits, for
  figures — the web's pair. Barlow is no longer bundled. Prices that were set
  in the word face (the quote list's big digits, table prices, sheet facts) now
  use the figure face.
- **The kit** (`components/ui.tsx`, `lib/surfaces.ts`):
  - `Button` — filled kinds have a light along the top (`Gloss`), a darker
    foot, a glow in their own colour (`glow()`, a `boxShadow`), a press that
    gives and springs back, and a sheen that runs across once (`Sheen`,
    `usePress`). The web's `.tp-btn`.
  - `TradeButton` — SELL and BUY as the web's ticket draws them: solid with
    the price large, pips largest; washed with an edge for the side not chosen
    (the ticket); ⚡ and an amber edge when one-tap is armed. Used by the quote
    sheet, the chart's order bar and the ticket.
  - `Segmented` — the chosen label sits on a thumb that slides on a spring.
  - Cards lift off the page by day with a soft two-layer shadow; at night the
    hairline edge separates. Inputs take a focus ring. Chips are pills that
    fill with the signal; side tags are pills with ▲ or ▼.
  - The dock's lit tab glows; the account chip in every header is a pill.
- **The account as a card** (`components/hero-card.tsx`): the signal blue in a
  gradient, a soft light in its corner and a faint rising line at its foot,
  with the figures in white — on the account screen and at the top of Trade.
  The line has no axis and no figures and cannot be read as a price.
- **Quotes:** the list sits in one card; the families are pills, the chosen one
  filled in ink; the day's change is a tinted pill.
- **Chart:** candles in the web's brighter pair; stop and target tags are pills
  with a shield or a bullseye; a position's label is a pill of segments (▲/▼
  and size solid, P&L on its own wash, ×). While a line is held, a band runs
  from the entry to the finger in the level's colour, with the level's tag
  riding on it. The question that follows a drop now says what the position
  would make or lose at that level and the reward to risk
  (`lib/level-outcome.ts`: the engine's `grossPnl`, exact decimals). It says
  nothing when the instrument is priced in another currency than the account's:
  the phone has no conversion rate, and a figure converted at 1 would be wrong.
- **Moments** (`lib/trade-moments.ts`, `components/moment-overlay.tsx`): a
  position opening, a target reached, a stop, trailing stop or stop-out. Each
  comes from the server's own frame (`position.created`, `position.closed`
  with its reason), never from the phone guessing that a price touched a line.
  A card drops in under the status bar over every screen. A target bursts
  into sparks; a stop jolts once. The chart showing that instrument plays the
  web's moment where it happened (`window.__moment`). A partial close plays
  nothing. With reduce-motion on, the card is still and the chart plays
  nothing.
- **Splash** follows the phone's scheme (`#EEF1F6` or `#0C0E15`).

Checked with `scripts/preview-mobile.ts` in both schemes, with positions,
history and both moments seeded on the local API.

## The look (0.8.0)

A trading terminal's: near-black (`#07090D`) with cards on a hairline edge,
prices in tabular figures, buy and sell as tinted tiles (`PriceTile`), money
made in blue. The kit is `components/ui.tsx` — `Card`, `PriceTile`, `Chip`,
`SideTag`, `InstrumentBadge`, `Segmented`, `Button` — and every screen is built
from it. An instrument wears a mark derived from its code alone
(`lib/instrument-mark.ts`: a pair by its base currency's sign, a metal by its
symbol, a coin by its sign), so one added tomorrow is marked too.

- **Quotes:** search, family chips (Forex, Metals, Crypto), and per row the mark,
  the spread or the session, and SELL/BUY tiles that open that side's ticket.
- **Chart:** the instrument's mark, bid and spread above the chart; SELL/BUY
  tiles below it with the live prices.
- **Trade:** equity large with floating P&L beside it, a bar of margin used
  against equity, then balance, margin, free margin and level; positions as cards
  with a side stripe, the mark, a side tag and SL/TP chips (red/blue).
- **Ticket:** the chosen side fills its tile; order kind and price/points are
  segmented controls; lots on a stepper that walks the instrument's grid
  (`stepLots`, exact decimals). Points are measured with the instrument's own
  price precision from `/symbols/:code` — not counted from a price string, which
  the server writes without trailing zeros (0.7.x made 500 points on gold 50.0).
- **Sign-in:** the firm's name over a glow, three plain facts as pills. A sign-in
  that never reached the server names the address it tried
  (`login.unreachableHost`), which tells "the server is down" from "this network
  cannot see it".

## As MetaTrader and TradeLocker show it (1.7.0)

- **Quotes, MetaTrader's list** (the default). Each row shows:
  - the day's change in percent and in points (blue up, red down);
  - the symbol;
  - the quote's time and the spread in points;
  - bid and ask large, pips enlarged, each coloured by its last tick;
  - the low and high under them.

  The range is the last 24 hourly bars from the platform's own candles,
  widened by the live bid, all compared as decimals. The day's change is
  measured from the first of those bars. The header button switches to
  **TradeLocker's table** (instrument, bid, ask, spread; green and red by
  tick).

  In both views the instrument opens the chart, the bid sells and the ask
  buys: the ticket opens, or with one-tap the order goes. These are separate
  buttons, not nested ones, so a press means exactly one thing. (Nested, a
  press on web opened both.)

- **Chart, TradeLocker's way:**
  - Each position's label is `-0.2 | +157.20 USD | ×`: the signed size, the
    P&L in the account's currency, and a cross. The cross asks "Close XAUUSD
    SELL 0.2 at the market price?" and closes with the Trade tab's own
    request and key.
  - Bid (blue) and ask (red) are dotted lines labelled on the price scale.
    The candles' own last-price label is off, since it repeated the bid.
  - The header shows the account's floating P&L.
  - Under the chart are MARKET, SL and TP (they open the full ticket). Then
    "Init. margin ~458.17 USD (0.46%)": the server's preview for this size,
    as a share of free margin, refreshed when the size changes and every
    5 seconds as the price moves.
  - At the bottom are solid SELL and BUY buttons, price over side.
- **Sign-in in motion** (`components/motion.tsx`): the mark springs in; the
  name, tagline, chips and form fade up in turn; two soft lights drift and the
  candle drawing floats. Switching sign-in, register and reset fades the form
  in again. A language switch (English / فارسی) and the version sit at the
  foot. All motion stops with the phone's reduce-motion setting. There is no
  price ticker here: quotes need a session, and the screen does not invent
  them.

## Sign-in as a brand stage; the Trade tab completed (1.10.0)

**Sign-in, redesigned again.** The owner chose a full-screen brand. The dial
from 1.9.2 is gone.

- `BrandStage` (`components/auth.tsx`) fills the top 42 % of the screen with
  five soft lights in the name's colours. Each light is an SVG radial
  gradient that fades to nothing, drifting and breathing on its own loop
  (8–12.5 s, sine easing, native driver), so they blend like light on glass
  and the picture never repeats exactly. The mark (88) springs in on a raised
  tile, with the wordmark at 34 and the line under it.
- The form is a sheet (`RiseSheet`): rounded top corners, a grabber, and a
  spring rise from below as the screen opens. It overlaps the stage's lower
  edge. The fields, the sliding switch, the action button and the shake are
  unchanged from 1.9.2. On the web, the browser's own focus outline is now
  fully off (`outlineStyle: 'none'`).

**The Trade tab, completed** (the owner picked all four):

- **Account readout, always in full.** Equity, floating P&L and free margin
  on top; balance, margin and margin level under them. A thin bar shows the
  margin level with the account's own margin-call and stop-out marks
  (`marginGauge`, levels from `/accounts/:id/settings`). It no longer
  collapses.
- **Close options.** "Close all (n)" first asks which: all, the profitable
  ones or the losing ones, each with its count. Then the usual question in
  words, then one `close-all` command with the chosen ids. Which positions
  count is decided by `pickBook` (`lib/book-view.ts`, tested) on the figures
  on screen. Flat and unpriced positions are in neither group. A ticked
  selection still closes directly as "Close (n)".
- **Partial close.** A row's actions now include Partial. Type the lots to
  close (less than the position, since the × closes all of it), then press
  "Close n lots". This sends `POST /positions/:id/close` with `{ volume }`. The
  lot grid is the server's to check.
- **Today.** A third segment lists the trades closed today, with the day's
  net, from the same `/trades` and the same `groupByDay` as History (so the
  two agree), and a link to all history.
- **Sort and filter.** One button steps through newest, P&L high to low, P&L
  low to high and symbol (`sortBook`; an unpriced position sorts last). When
  the book holds more than one symbol, chips narrow it to one.

**Dock fix.** On a screen reached from More, More is lit. Pressing it used to
do nothing because it counted as "already there". It now goes back to More.

## Compact positions and the dock (1.9.3)

- **Position rows are compact.** Each row is two lines, about half the old
  height:
  - the badge (24), the symbol, the side-with-size tag and the time held;
  - then open → now, followed by SL and TP in their colours, only when set.
    The dash chips for missing levels are gone.

  On the right is the P&L at body size, with the points under it, and a 26-point
  round ×. Rows still sit in one box (`listRow`), and the expanded actions are
  unchanged.

- **The bottom bar is a dock** (`components/dock.tsx`, passed as `tabBar`). It
  is an inset panel with rounded corners and a soft shadow, lifted off the
  page's edge. A lit block of the signal colour's tint, with a short signal bar
  along its top, springs across to the pressed tab, and the chosen tab's icon
  and label turn the signal colour. Only the five tabs are drawn. A screen
  reached from More keeps More lit. Pressing a tab emits React Navigation's
  `tabPress` event before navigating, as the stock bar does. With
  reduce-motion on, the block moves without travelling.

## The sign-in screen, redrawn (1.9.2)

The owner found the sign-in screen too plain and asked for newer buttons and
fields, a new design, and animation. Its pieces are in
`components/auth.tsx`:

- **`InstrumentDial`.** An instrument's bezel around the mark: sixty ticks,
  every fifth longer, a three-quarter scale, and an arc of the signal colour
  that sweeps round once as the screen opens (1.4 s). A thin scan line then
  turns slowly inside the dial. It is decoration and shows no figure. No
  invented price appears anywhere on this screen.
- **One orchestrated opening.** The arc sweeps, the mark springs in at the
  dial's centre (350 ms), then the name, the line under it and the form follow
  (550 / 650 / 750 ms). The candle drawing and the feature pills are gone.
- **`SlideTabs`.** Sign in / Create account, with a lit block that springs
  across to the chosen side and a bar of the signal colour along its foot.
- **`AuthField`.** The label sits in the field while it is empty and rises
  to its top edge (scaled to 78 %) once it is focused or filled, so a filled
  field still names itself. The edge and the icon take the signal colour
  while focused. On the web the browser's own outline is suppressed, since the
  box draws the focus.
- **`ActionButton`.** Full width in the signal colour. While the request
  runs, a bar travels along its foot. While it cannot be pressed, it is
  neutral rather than a faded amber.
- **`Shake`.** A refused sign-in shakes the message once, so the eye goes to
  it.
- **Forgot password?** is a text link under the password field, and "Back to
  sign in" is a link under the reset form. Neither is a second full-width
  button any more.

Everything respects reduce-motion. With it on, the dial is drawn, nothing
turns, and every piece is simply in place.

## Instrument panel: the 1.9.0 design

The owner asked for a new design across the whole app, in the "instrument
panel" direction: precise and calm, a tight grid, one bright signal colour
taken from the logo, and numbers as the hero.

- **Palette** (`lib/theme.ts`). Cool slate instead of black: background
  `#0F151D`, surface `#161E28`, raised `#1E2834`, sunken `#0B1118`, edges
  `#243041` / `#34445A`, text `#E8EEF5`. The signal colour is the mark's amber,
  `#FFB84D` on dark and `#B45309` on light, so it still reads as text. It is
  used for exactly three things: what can be pressed (the primary button), what
  is selected (the active tab, the chosen lot size, the active timeframe) and
  what has the focus (a field being typed in). Trading colours keep their
  meanings and stay out of the chrome: green buy, red sell (`#FF6369`, lifted from `#F0484F` so it clears 4.5:1 on the dark surfaces), blue
  money made. Warning moved to orange (`#FB923C`), so a demo badge is not
  mistaken for the signal.
- **Ink tokens.** `onAccent` (dark ink on amber in the dark theme, white on
  the deep amber in light) and `onSide` (white on buy and sell fills).
  `Button` picks between them. A filled button that cannot be pressed turns
  neutral, rather than showing a faded colour.
- **Type** (`lib/fonts.ts`). Barlow for words and Barlow Semi Condensed for
  figures. Both are drawn from road and instrument lettering. The figure face
  is narrower, so long prices fit, and `themedStyles` gives every style set in
  it tabular digits (`fontVariant: ['tabular-nums']`, checked: both faces carry
  `tnum`). A ticking price keeps its place. Vazirmatn and JetBrains Mono are no
  longer bundled. Persian is not offered (19 Nov decision); if it ever is, its
  glyphs fall back to the system face.
- **Corners** are tighter (4 / 6 / 8 / 10) and box headings are sentence case
  (`boxTitle`), no longer tracked capitals.
- **Tab bar.** The active tab is lit like a selected instrument: a short bar of
  the signal colour along its top edge, and the icon and label in that colour.
  It no longer sits on a pill.
- **Trade tab.** The account is a readout strip (equity, floating P&L, free
  margin side by side, with rules between them). Pressing it opens balance,
  margin, margin level and currency. Positions keep the screen.
- **Sign-in.** A faint fall of light and two thin dial rings behind the mark
  replace the coloured washes.
- **Chart.** The bid line is drawn in the profit blue, since the signal colour
  is reserved for the chrome.
- **1.9.1: every list is one box.** `listRow`, `listRowFirst` and
  `listRowLast` (`lib/surfaces.ts`) draw a list as a single box, row under row
  with shared rules. Open positions, pending orders, notifications and each
  day of history use them, so no list is a stack of loose cards any more.
  Switches use the signal colour for their track and one white thumb, whether
  on or off.

## Positions as TradeLocker lists them (1.8.1)

- **One list, not separate cards.** The open positions sit in a single box,
  row under row with a rule between them, under a small column heading
  ("Instrument · open → now" and "P&L").
- **Each row:**
  - on the left, the instrument's badge, the symbol and a side tag carrying the
    size ("SELL 0.1");
  - under them, the open price → the current price, the current price coloured
    by the result;
  - then the SL and TP chips and how long it has been held;
  - on the right, the P&L large, with the move in points under it ("+139 pts",
    measured in the position's favour: up for a buy, down for a sell, by
    `pointsBetween`, in decimal);
  - at the far right, a round **×** that asks before closing, in a sentence
    that names the amount ("Close 0.1 XAUUSD and realise -2.20?"), as before.
- **A tap on the row opens Chart, Select and SL/TP.** Close moved to the ×, so
  it is no longer repeated there. The levels are no longer repeated as a
  sentence either, since the chips show them. The sentence appears only when
  the position trails.
- The scenario test closes a position by its row's ×.

## One look, and the GoTrade.io name (1.8.0)

- **The name** is written **GoTrade.io** (`app.json`, the launcher label,
  `app.name`). `Wordmark` sets it letter by letter in five brand colours
  (`brandBlue`, `brandCoral`, `brandAmber`, `brandTeal`, `brandViolet` in
  `lib/theme.ts`, each tuned for the dark and the light palette), with ".io"
  quieter. A firm's own name from Admin → Branding is still set plainly. A
  stored name spelled "gotrade.io" is shown as GoTrade.io.
- The owner asked for the name "coloured like Google's logo". The idea is the
  same: a multicoloured wordmark. The colours and their order are GoTrade's own,
  not Google's. Copying another company's brand colours onto a trading app's
  name would read as borrowing its trademark.
- **The mark** is the name's first letter: the G drawn as one stroke in those
  colours flowing into each other, with the rising arrow in teal, on a
  dark tile. `components/logo.tsx` and `assets/images/logo.svg` draw the same
  thing. The launcher icon, the adaptive icon (foreground and background) and
  the splash were rendered from that SVG, and `expo prebuild` regenerated the
  Android resources. After the prebuild, gradle.properties' build tuning was
  restored.
- **Surfaces** (`lib/surfaces.ts`): `box` (a card on the page), `sunken`
  (something set into it: a field, a fact tile, a stepper, a segment track),
  `raised` (the selected segment, a secondary button), `boxTitle`, `field` and
  `fieldLabel`. Screens spread these into their styles instead of each spelling
  its own fill, corner and edge. Every box now has the same 1-point edge. The
  hairline edges, which vanished on some screens, are gone.
- **One button** (`Button` in `components/ui.tsx`): primary, buy, sell, danger,
  secondary (`quiet` still accepted), outline. Two sizes, md (52) and sm (44),
  an optional icon, and one press response: a slight shrink and dim. Labels on
  filled buttons use `onAccent`.
- **One text field** (`Input`): label, the sunken box with the accent's edge
  while focused, an optional hint and a footer. The order ticket's fields are
  built on it.
- **No stray colours**: white on filled surfaces is `onAccent`, and the dim
  behind sheets and dialogs is `scrim`. Both are tokens with a value per theme.
  Positions' row actions (Chart, Select, SL/TP, Close) are equal-width raised
  buttons, with Close tinted red. The quote sheet's Chart and New order are
  raised buttons too.
- The candle art on the sign-in screen is kept faint, so the name reads over
  it.

## Points measured again at review (1.7.6)

Points are resolved to prices when they are typed, not on every tick, so the
preview does not become a poll. The cost was that a stop typed a minute before
pressing Review could sit well off its distance: 500 points typed against
4584.45 and filled at 4584.08 is a 463-point stop. Pressing **Review order**
now fetches a fresh preview, measures the points again from that price, and
only then shows the confirmation. What remains is the market moving between
review and the press of Place (the scenario test allows 0.6 on gold and saw
4.73 for a 5.00 stop).

## Quicker sizing on the ticket (1.7.5)

- **One-press sizes** under the volume stepper: 0.01, 0.1, 0.5 and 1 lot,
  only those the instrument can trade, at or above its minimum and on its step
  grid (`quickLots` in `lib/level-points.ts`, tested). They appear once the
  grid is known. The one matching the typed volume is highlighted. The server
  still snaps the volume and the preview shows what will trade.
- **The trailing stop is behind "+ Add a trailing stop"**, the least used
  field. It opens whenever it holds a value, so a typed trail is never hidden,
  and it is absent when the firm has trailing switched off.

## Profile, notices and one way to write a date (1.7.4)

- **Profile & security** opens with who you are (initials, name, email, the
  date you joined), then an **Account security** checklist: email confirmed,
  two-factor sign-in, identity verified. Each says Done or Not yet, read from
  the same records the cards below show. The role reads "User", not "USER".
- **Words are not figures.** `Figure` takes `text` for names, addresses,
  statuses and symbols: the text face, not regrouped as a number. Used on the
  profile, the identity-verification card and the ticket's symbol and side.
- **Dates** go through `shortDay` / `shortMoment` (`lib/format.ts`): "2 Dec
  2026, 14:05", 24-hour, in the phone's time zone. `toLocaleString` gave
  "12/2/2026" on an English phone, which half the world reads as 12 February.
  Trade open and close times keep their seconds. Used on the account, profile,
  sessions, identity expiry, notices, order expiry and history.
- 1.7.7 finished the job: `clockTime` ("15:04", 24-hour) for the closing time
  on history rows and the last tick on the quotes list, and `dayHeading`
  ("Wed 2 Dec") for history's day headings. No screen formats a date or time
  through `toLocale*` any more, except the weekday a closed market reopens.
- **Notifications** with nothing in them show a bell and say what will appear
  there.

## What a stop or a target would make (1.7.3)

- **The ticket shows the money at each level.** Under the stop loss and the
  take profit, in price or in points, a line reads "≈ -53.60 USD if hit, before
  fees". The figure is the server's: `POST /orders/preview` now answers
  `atStopLoss` and `atTakeProfit`, the price P&L at that level by the same
  `grossPnl` a close settles with, in the account's currency at today's rate,
  rounded as a settlement is. Before commission and swap, and labelled so.
  `null` for a level that was not given or is not a number.
- Shown for market orders only. A resting order fills at its own price, so the
  same figure would describe a different trade.
- The ticket shows the figure only while the preview answers the request as it
  stands now (`previewedFor`). While a newer preview is on its way, the line is
  hidden rather than left showing the old stop's figure.
- `test/integration/order-preview.test.ts` opens a position at the previewed
  price, closes it at the target, and holds the trade's gross P&L to the
  previewed figure.
- **The Trade tab's account card.** Equity is large with the floating P&L
  beside it. Balance, margin, free margin and margin level sit two by two
  underneath. Three tiles across used to cut figures short ("Balance 99,99…").

## The account screen, and demo or live everywhere (1.7.2)

- **Demo or live is always on screen.** `AccountTypeBadge`
  (`components/account-type.tsx`) is amber for DEMO and green for LIVE, with
  the word written out so colour is never the only signal. `AccountHeaderChip`
  puts the badge and the account number in the header of every tab, the order
  ticket and the instrument chart; pressed, it opens the account. The account
  chooser and the list under More use the same badge.
- **The account screen** describes the selected account (`useAccounts`):
  - a summary card: number, currency and leverage, DEMO/LIVE and status, a
    large equity figure, balance and floating P&L, and one line on what the
    account type means (virtual funds, or real money);
  - margin: used, free and level, with a bar (`lib/margin-gauge.ts`) marking
    the account's own stop-out and margin-call levels from
    `/accounts/:id/settings`. With nothing open the bar is empty and the level
    reads "No margin in use", not a made-up 100 %;
  - performance: realised today and all time;
  - details: number, type, status, currency, leverage, opening date, margin
    call and stop-out levels, and position limits when the account has them;
  - the last six balance movements from `/accounts/:id/ledger`;
  - the other accounts, to switch to, when there is more than one.
    State, settings and ledger load separately, so one failing does not blank
    the others. Live frames from the socket still update the figures.
- **Sign-in is English only.** The language switch was removed from the login
  screen. The app offers English only (`OFFERED` in `lib/i18n.tsx`), so the
  Persian button did nothing.

## The quotes list, redrawn (1.7.1)

- **One bar:** family tabs as underlined text, a search toggle and a list/table
  toggle in one slim row. The search field replaces the tabs while it is open.
- **Rows as MetaTrader draws them:** badge, the day's change (percent and
  points), code, the last tick's time and the spread; on the right Bid and Ask
  with the pips large and the fractional pip raised, and the day's L/H below.
  The change is coloured by its points, so a move of -1 point that rounds to
  0.00% is not shown as a gain. Flat is muted.
- **A price is not a button.** Tapping a row opens a sheet for that instrument:
  SELL and BUY at the live prices, the spread, L/H and session, Chart and New
  order. With one-tap armed, SELL/BUY in the sheet send at once and the sheet
  stays open; otherwise they open the ticket. A scrolled list can no longer
  place an order by an accidental tap.
- The first one-tap press still asks once. The sheet closes for that question,
  so it is never hidden behind it.
- The table view keeps Instrument, Bid, Ask and spread in columns.

## Light and dark, a tour, and history worth reading (1.6.0)

- **Appearance: System, Dark or Light** (Settings), remembered on the device.
  `lib/theme.ts` holds two palettes, and `theme.colors` reads whichever is
  active when it is read. Every screen's styles come from `themedStyles`, which
  rebuilds them when the palette changes; `StyleSheet.create` would have kept
  the first palette for ever. On a change the navigator is re-rendered under a
  key and `RememberRoute` puts the trader back where they were. The session,
  socket and account above it are not touched. `app.json` is now
  `userInterfaceStyle: automatic` (with `expo-system-ui`), so System follows the
  phone. Dark stays the default.
- **Sign-in and registration:**
  - a heading for each mode and fields with icons;
  - show/hide password;
  - a strength bar for a new password (`password-strength.ts`). This is
    guidance only: the 12-character rule still decides;
  - decorative candles behind the mark. They are a drawing, not data.
- **History:**
  - periods (3 months, 1 year, all) for the summary and the list;
  - the period's net with return, a win-rate bar and four figures;
  - trades grouped by the day they closed, with each day's exact total
    (`history-view.ts`, summed as decimals);
  - per trade: how long it was held, the close reason coloured (target blue,
    stop red), and a tap for gross, commission, swap and the open and close
    times;
  - money always to two decimals.
- **Trade tab:** a card's edge is blue in profit and red in loss. The book bar
  shows the whole book's floating result, summed exactly and left out if any
  position has no price. Each card says how long it has been open.
- **The tour** (`components/tour.tsx`, `lib/tour.tsx`): five slides shown once
  per device after the first sign-in, skippable, and shown again from Settings
  → "Show the tour". Each slide's picture is a schematic of the screen it
  describes, not data.

## The chart takes the screen (1.5.2)

- The instrument is chosen from its name in the header, as TradeLocker does:
  "XAUUSD ▾" opens a sheet listing every instrument with its live price. The
  row of chips this replaces cost the chart a line.
- The header price uses the instrument's decimals, and the spread is shown in
  points.
- Timeframes are one compact strip with the active one lit inside it, instead
  of seven separate buttons.

## Signing with gotrade.io's own key

The APKs built here are signed with Android's public debug key, which anyone
can use and Google Play does not accept. The release key is the owner's and
stays on the owner's computer; nothing here ever holds it or its password.

- `scripts/android-signing/make-key.sh` creates the key once, in
  `~/.gotrade/gotrade-release.jks` (outside Documents and the repository,
  mode 600). keytool asks for the password. The script refuses to overwrite an
  existing key, because every release must be signed with the same one.
- `scripts/android-signing/sign.sh <apk>` re-signs a built APK with that key
  using `apksigner.jar` (Android build-tools, Apache 2.0; placed beside the
  script, not committed) and verifies the result before saying it is done.
- Back up the key file **and** its password. Play accepts updates only from
  the key an app was first published with.
- A phone with a debug-signed build must uninstall it once before installing a
  build signed with the release key: Android refuses an update whose signer
  changed.

## Positions show their levels (1.5.1)

- Each position card has a third line with the stop and the target themselves
  (`SL 4,580.44`, `TP 4,594.45`), or a faint dash when none is set. Before,
  there was only a lit chip that said one existed.
- Entry, current and history prices use the instrument's decimals and are
  grouped. `usePrecisions` (`lib/precisions.tsx`) reads every instrument's
  precision once per signed-in client.
- `groupDigits` also groups a figure followed by a currency or a percent
  (`45,831.10 USD`, `7,272.68%`): the ticket's review and the margin level.

## Prices as a terminal shows them (1.5.0)

- **Every price has the instrument's decimals** (`lib/price.ts`, `fixPrice`).
  The server sends decimals without trailing zeros, so BUY could read `0.7158`
  beside SELL `0.71578`, and a gold price could read `4585`. Padded on the
  string, never through a float.
- **The pips are drawn large** (`splitPips`, `PipDigits`), as MT5 and
  TradeLocker draw them: on a 3- or 5-decimal quote the last digit is a
  fractional pip, drawn small, and the two before it are the pips
  (`1.08` `74` `4`); otherwise the last two digits (`4,585.` `18`).
- **The quote list is a dense watchlist.** It is one surface with one row per
  instrument: the mark, the symbol, the day's change and the spread in points
  (`spreadPoints`), then compact SELL/BUY on the right. About eight instruments
  fit on a phone instead of four. The row opens the chart.
- **Thousands are grouped** on the Trade strip, the account figures and every
  P&L.
- **The tab bar** is tall enough for its labels; at 60 their descenders were
  cut off.
- **An empty list says what would fill it.** Positions, orders and history show
  an icon and a hint, and positions offers "Go to Quotes".
- Chart tags and the ticket's points hint use the instrument's decimals too.

## The last candle is live (1.4.1)

Until 1.4.1 the chart loaded its history once and drew nothing more: the
in-progress candle stood still until the screen was reopened. The chart now
subscribes to the `candles` channel for the instrument and timeframe on screen
(`RealtimeClient.watchCandles`, re-sent on every reconnect) and draws each
`candle.update` frame — the server sends one per tick — with `__updateBar`
(`live-candle.ts` decides whether a frame belongs to the chart). After a dropped
connection the history is reloaded, then the live bar carries on. Only the
chart listens; the frames do not re-render the other screens.

A candle moves only when its instrument's price does: over the weekend forex and
metals are closed and stand still, and an instrument whose source is down
(fastFOREX without an active subscription) has no ticks to draw.

## Several trades on one chart (1.4.0)

Trades opened one after another on the same symbol each keep their own lines:
entry in the side's colour, and that trade's stop and target. When there is more
than one, they are numbered oldest first (`#1`, `#2`…) and every tag carries the
number — `#2 BUY 0.1 · 4582.76 -4.60`, `#2 SL 4579.52`. The lines sit at the exact
price; only the tags move. Tags that would cover each other are stacked just far
enough apart, and a thin leader joins a moved tag to its line (`placeTags()` in
`chart-html.ts`, re-placed each frame the scale moves). The tag layer sits above
the chart's canvases (`z-index`) — without it the tags render underneath. The web
terminal does the same (`positionNumbers()` in `lib/chart-levels.ts`); its risk
bands are drawn only when one trade is on the chart, since overlapping bands of
several trades say nothing.

## gotrade.io (1.3.0)

The app is **gotrade.io**: the launcher label, the default name on the sign-in
screen (`app.name`; a firm's branding name still replaces it), the icon and the
splash. The mark is a G drawn as one white stroke with a rising arrow leaving
it at the top right, on a navy-to-blue square (`assets/images/logo.svg`, drawn
in-app by `components/logo.tsx` so app and icon agree). Android gets an
adaptive icon (`adaptive-foreground.png` on `adaptive-background.png`, the glyph
inside the safe zone) and the splash from `expo-splash-screen`. The wordmark
sets ".io" in the arrow's teal.

After changing an icon or the name, run `expo prebuild` (as `build-android.sh`
does) — the native resources are generated from `app.json`.

## Closer to TradeLocker (1.2.0)

- **SELL/BUY tiles** in the list and under the chart are compact (40 high, the
  price at 13); under the chart the lots stepper sits between them.
- **The tab bar sits above the phone's navigation bar:** the app draws edge to
  edge, so the bar adds the bottom inset itself instead of a fixed height.
- **One-tap** is switched only in Settings now. The first press after arming
  opens a sheet — "One-tap trading is on" — naming what this press will send;
  "Send … and don't ask again" sends it and is remembered until one-tap is
  switched off.
- **Trade:** three compact figures across — equity (with floating P&L under
  it), margin (with margin level), free margin (with balance) — and positions as
  TradeLocker's cards: the mark, the symbol and a P&L pill on one line; side,
  lots, entry → current and SL/TP chips (lit when set) on the next. A tap opens
  the card's actions (Chart, Select, SL/TP, Close); "Close all (n)" floats at
  the bottom.

## Depth (1.1.0)

- **Quotes** are two-line cards: the mark, the name, a day's sparkline (hourly
  closes from the platform's bars with the live bid as the last point,
  `components/sparkline.tsx`) and the day's move as a percent (`lib/spark.ts`,
  decimals, for the eye only); below, SELL and BUY tiles with the spread
  between them. The bars are fetched once when the list opens — no poll.
- **Chart** shows the day's move under the price.
- **Trade**'s account card sits on a dark-blue gradient (`expo-linear-gradient`);
  the sign-in screen has the same light above its mark.
- **Tab bar:** the active tab's icon sits on an accent pill.

## One scale for everything (1.0.0)

Sizes come from `lib/theme.ts`, not from the screen:

- **Type:** seven sizes — caption 11, label 12, small 13, body 15, title 17,
  heading 20, display 28 (`theme.type`).
- **Space:** `theme.spacing(n)` snaps to a 4-point grid, so 4, 8, 12, 16, 24…
  whatever fraction a style asks for; raw paddings and gaps are multiples of 4.
- **Controls:** chips and segments 36, tiles and inputs 44, buttons and steppers
  52 (`theme.control`).
- **Corners:** 6, 8, 12, 16 and pill (`theme.radius`).

A labelled figure keeps its label whole and wraps a long value (an email) under
itself, right-aligned, instead of over the label.

## Trading from the chart and the list (0.9.0)

- **One-tap** (`lib/one-tap.tsx`): off by default; switched on in Settings or
  under the chart, after a sentence saying a press will now send a market order
  with no review. Offered only where the firm allows `quick_trading` and
  `mobile_trading`. Armed, SELL/BUY on Quotes and the chart send at once with the
  lots shown under the chart (kept on this device, stepped on the instrument's
  grid). One idempotency key per press, one order in flight at a time; the
  server checks margin, risk and session as for every order. "Opened … at …" is
  said from the server's answer; a refusal is said in the server's words.
- **Prices move visibly:** a SELL/BUY tile takes the colour of the last move and
  washes in it briefly (`PriceTile`); off under reduced motion.
- **A position opens its chart:** tapping a position card goes to that
  instrument's chart, where its lines are drawn.
- **Stops and targets by dragging** (`lib/chart-drag.ts`, `__setLevels` in the
  WebView): touch a position's entry line and drag — below a buy's entry (above
  a sell's) is a stop, the other side a target — or drag an existing stop or
  target. A preview line follows the finger; the release asks "Set the stop loss
  at …?" and only Set sends the PATCH. The confirmed lines move when the server
  answers; a refusal leaves them, with its reason.
- **Sounds for opened and closed trades without push:** a phone with no push
  token (an APK built without the firm's Firebase config) sounds trades from the
  socket frames and its own fills (`trade-sound.ts`), keyed by the position so a
  fill sounds once, with the trader's sound settings. Where push works, push
  stays the only route.
- **Marks:** a currency pair shows its two flags, base in front; metals and
  coins their discs.
- **Type:** Vazirmatn for words — Persian and Latin from one family — and
  JetBrains Mono for figures, bundled (`lib/fonts.ts`), each weight its own
  family because Android chooses a face by family, not by weight.

## Profit is blue

Money made is blue (`theme.colors.profit`, the web's `--color-terminal-profit`),
money lost red; a price change stays green/red (`changeColor`) because a market
rising is not money made. A live P&L figure (`PnlText`) washes briefly in the
direction it moved — compared as exact decimal strings (`moved`), never through
a double — and does not animate when the phone asks for reduced motion.

## Three states, two boxes

`protective-levels.ts` is a whole tested module for what looks like form
plumbing, because the API distinguishes three states a text input cannot:
`null` clears a level, omitting the field leaves it unchanged, a value sets it.

Collapse that wrongly and a trader is either protected when they believe they
are not, or unprotected when they believe they are — and neither is visible on
the screen afterwards.

A resting order needs _both_ rules at once. Price and volume are not nullable —
an order without a price is not an order — so an empty box there means "leave it
alone", and sending nothing for it lets the trader's other changes land instead
of the whole patch being refused over one blank field. Stop loss and take profit
keep the clearing semantics. Two different rules on one form is exactly what
gets written by hand twice and then quietly diverges.

## What the profile screen shows, and what it does not

Identity verification is not here. It was, from the day the record existed until
23 December, and took documents with the camera; it went when the owner decided
that nobody is asked for them (see [kyc.md](kyc.md)), and the camera permission
and the photo picker went with it. A firm that switches it on uses the web.

It is who you are: the name, which can be changed here, the email address and
whether it is confirmed, and the way to ask for help. What protects the account
is a screen of its own, Security: the password and the connected Google, Apple
and Facebook accounts ([external-sign-in.md](external-sign-in.md)), two-factor
sign-in, the app's lock, where the account is signed in, the devices with
access, and what has happened to it lately.

Two-factor enrolment was kept off the phone until 23 December, because it shows a
secret once and a phone can be read over a shoulder. The authenticator is on the
same phone, though, and the web page asked its owner to photograph one screen with
the other. Here a button hands the key to the authenticator app, the key can be
copied for one that is elsewhere, and the recovery codes are shown once, to be
copied somewhere safe. They are also taken at sign-in now: the field there took
eight digits and nothing else, so the one time a recovery code is for was the one
time the phone could not take one.

## History's summary

The History tab opens with the last three months as the server counts them —
net result, return, trades won and lost, profit factor, average win and loss —
from `GET /accounts/:id/performance`, the endpoint behind the web's Analytics
page. Nothing is computed on the phone; a figure the server withholds is a dash
with the reason, and the trade list still shows if the summary cannot be read.

## What is not built yet

- **The lock, the trip to a provider's page and back, opening an authenticator and a
  real push** have not been tried on a device. The browser preview cannot show them,
  and the provider's page needs the provider's keys as well.
- **Opening a live account.** No surface does it: registration opens demo ones
  ([wallet.md](wallet.md)), so on most accounts the wallet can take a deposit and
  pay it out, and has no trading account to move it to.

## Colour tweaks shared with the web (1.10.1)

The web adopted this palette, and its accessibility checks (axe, in
`pnpm smoke:web`) measured every pairing. Four values moved so both apps pass
the same bar: dark sell/negative `#FF6369`; light warning `#9A3A06`; and the
light theme's brand letters darkened to blue `#1D4ED8`, coral `#C2272E`, amber
`#9A4A06`, teal `#0B6F66`, violet `#6D28D9`. They are in `lib/theme.ts` and
reach the phone in 1.10.1.

## Drawn instrument marks, empty-state drawings, larger captions (1.11.0)

- **Instrument marks** (`components/instrument-art.tsx`) are drawn with
  `react-native-svg`, the same drawings as the web's:
  - a currency pair is two simplified national flags in discs on the
    diagonal, cut apart by a thin ring;
  - a metal or a coin is a struck disc with a sheen and its symbol.

  They replace emoji flags, which every phone maker draws differently, and
  which some Android builds show as two letters. `InstrumentBadge` keeps its
  name and size, so no screen changed.

- **Empty lists** take `art` on `Empty` (`components/empty-art.tsx`):
  positions, orders, history, alerts, search, inbox. Each is a line drawing
  with one stroke in the signal colour. The strokes draw in once, staggered,
  and appear at once with reduce motion on. Loading states keep plain text.
  Used on:
  - Trade (no positions);
  - Orders;
  - History;
  - Today;
  - Notifications;
  - a Quotes search with no match.
- **Type**: `caption` is 12 (was 11), the same floor as the web's.
