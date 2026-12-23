# Signing in with Google, Apple or Facebook

A person may open and enter an account here with one they already hold at
Google, Apple or Facebook. The provider says who they are over there; everything
after that — the account, the second factor, the session, what they may do — is
this platform's own, exactly as after a password.

A provider is offered when its keys are configured and does not exist when they
are not. Nothing is shown for one that cannot work.

## The route

```
 browser or phone              this platform                provider
    │ start (challenge) ─────────►│ remembers the sign-in       │
    │◄───────────────────── url ──│                             │
    │ ────────────────── the person goes there ────────────────►│
    │                             │◄── callback: code, state ───│
    │                             │ ── exchange, verify ───────►│
    │◄── back to our page, #ticket│                             │
    │ complete (ticket, verifier)►│ who is this, here?          │
    │◄── a session, as sign-in ───│                             │
```

| Route                                          | For                                                               |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `GET /auth/external/providers`                 | Which buttons to show                                             |
| `POST /auth/external/start`                    | Begins; answers with where to send the person                     |
| `GET`/`POST /auth/external/:provider/callback` | Where the provider returns them (Apple posts); always a redirect  |
| `POST /auth/external/complete`                 | The client collects the result, and answers as `/auth/login` does |
| `GET /auth/external`                           | Every way into the signed-in person's account                     |
| `POST /auth/external/connect/start`, `connect` | Connects a provider from the profile                              |
| `DELETE /auth/external/:provider`              | Disconnects one                                                   |
| `POST /auth/password/first`                    | A first password, for somebody who never had one                  |

**The callback signs nobody in.** It leaves a ticket: good once, for ten minutes,
and only together with a secret (`verifier`) that never left the browser or phone
that began the sign-in — the platform was given its SHA-256 at the start. Two
attacks end there. A link that would sign a victim in to the attacker's own
account carries a ticket the victim's browser cannot use; and another app that
registers the phone's return address catches nothing worth having.

The ticket comes back in the page's fragment, which no server and no `Referer`
ever sees. The provider's own code is in the address of the callback, so that one
route is left out of nginx's access log and logged by the API without its query.

## What a provider's answer has to survive

Checked by `apps/api/src/auth/external/adapters.test.ts`, one bent thing at a
time:

- **Google and Apple** send an ID token. Its signature is checked against the
  provider's published keys, by RS256 and nothing else; it must be issued by that
  provider, for this application, unexpired, and carry the nonce this sign-in
  began with. Google's exchange also carries PKCE.
- **Facebook** sends no signed token. The access token is inspected before
  anything is read with it: live, and issued to **this** application. A token
  somebody obtained through their own app would otherwise sign them in here as
  whoever granted it.
- The callback address is built from configuration, never from the request.

## Who somebody is

By the provider's identifier for them, and nothing else. Addresses change hands;
a provider's identifier does not.

Somebody nobody knows opens an account, by the platform's own rules for that:
`REGISTRATION_MODE` and invitations apply as on the form. If the provider gave no
address — Facebook need not — they are asked for one, and confirm it by a link
like anybody else.

**If the address already has an account, they are asked to sign in with their
password and connect the provider from their profile.** One case is joined
without asking, because both ends are certain:

- the provider **runs** the mailbox: Google, for Gmail and for the organisations
  it hosts (`hd`) — its own rule for when its word is final;
- the address was confirmed **here**, by a link this platform sent;
- the account is a trader's, active, and has no other Google account on it.

If the account's own address was never confirmed, whoever opened it may have typed
somebody else's: joining would hand a stranger the account, or leave a stranger's
password on it. Staff connect a provider on purpose or not at all.

A provider gets a person as far as their password would. A disabled account stays
shut, and two-factor authentication is still asked for.

## Without a password

An account opened through a provider has none (`users.password_set`). The hash
stored for it is of random bytes nobody has seen, so any password presented is
simply wrong. What a password would be asked for elsewhere — turning two-factor
off, connecting another provider, choosing a first password — asks these people
for a **sign-in made in the last fifteen minutes** instead, which somebody holding
a stolen session does not have.

The last way into an account cannot be removed: disconnecting the only provider of
somebody without a password is refused until they have one.

Connecting a provider is a way in that survives a password change, so it takes the
password or a fresh sign-in, is a `WARNING` in the person's security feed, and
sends them an email.

## Setting it up

The callback address registered with a provider must be this, character for
character — `API_PUBLIC_URL` if it is set, otherwise `APP_PUBLIC_URL`:

```
https://<host>/api/v1/auth/external/google/callback
https://<host>/api/v1/auth/external/apple/callback
https://<host>/api/v1/auth/external/facebook/callback
```

Values go in `.env.production`; the API reads them when it starts, and refuses to
start with half of a provider's set.

| Provider | Where                                                                     | What                                                                      |
| -------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Google   | Google Cloud console, Google Auth Platform, a **web** client              | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                                |
| Apple    | Apple Developer account: a Services ID, and a key with Sign in with Apple | `APPLE_SERVICES_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` |
| Facebook | Meta for Developers, an app with Facebook Login                           | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`                                  |

Each company's own conditions, read on its pages on 23 December 2026:

- **Google.** The scopes used here (`openid email profile`) are its basic ones, and
  an app that asks for nothing more lets anybody in, even while its publishing status
  is "Testing": the list of a hundred test users is for apps that ask for more.
  Google shows the app's name and logo on its page only after verifying the brand;
  until then a person sees the domain.
  ([audience](https://support.google.com/cloud/answer/15549945),
  [production readiness](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview))
- **Apple** needs a paid developer membership and an HTTPS address with a domain, and
  says that a web service "must have an existing app in the App Store" to use it. There
  is no iPhone app of this platform in the store, so as Apple writes its rule this one
  waits for that. The key is downloaded once.
  ([configuring the environment](https://developer.apple.com/documentation/signinwithapple/configuring-your-environment-for-sign-in-with-apple))
- **Facebook.** `email` and `public_profile` need no App Review. They start at
  Standard Access, which lets in only people with a role on the app, and are switched
  to Advanced Access by hand once the app is live. To go live Meta asks for a display
  name, a contact email, a terms of service address, an icon, a category and a
  purpose; it also has fields for a privacy policy and for how a person has their data
  deleted. It says elsewhere that Advanced Access needs a verified business, without
  saying whether that holds for these two permissions.
  ([access levels](https://developers.facebook.com/documentation/development/graph-api/overview/access-levels),
  [basic settings](https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/basic-settings))
  Meta retires a version of its API about two years after the next one: the version
  is `VERSION` in `facebook.adapter.ts`.

A mistyped key shows in the API's log as "A sign-in through an identity provider
could not be verified", with the provider's own word for it: `invalid_client`,
`redirect_uri_mismatch`. The person sees only that it did not work.

## The phone

The app opens the provider's page in the system browser, never in a view of its
own — Google refuses those, and a person should see the address bar they type a
password under. It returns to `tradingplatform://auth/external`
(`APP_RETURN_URL`; the scheme is in `apps/mobile/app.json`).

What came back is only a ticket and says nothing about who it is for: the app
exchanges it, once, with the `verifier` it made before it left
(`external-trip.ts`). On Android the return opens the app at `auth/external`; on an
iPhone the browser hands the address back to the page that opened it. Either way one
screen finishes the trip, and says what happened when it did not work: cancelled,
too late, no address shared, or an account here already.

A provider's button is on the sign-in page only when the server has that provider's
keys (`GET /auth/external/providers`), and Security connects one to an account that
is already open, or takes it off. The buttons follow each company's own rules for
its mark and its words.

Tried in the browser preview with stand-in providers. The system browser, the way
back into the app and the providers themselves need a phone and real keys.
