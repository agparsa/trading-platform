#!/bin/sh
# Creates gotrade.io's private Android signing key, once.
#
# Run it on your own computer. keytool asks you for the password; it is never
# written into this repository, and the key is kept in your home folder,
# outside Documents and outside the project, so it is not synced or committed.
#
# Keep a copy of the key file AND its password somewhere safe. Google Play
# accepts updates only from the key an app was first published with: a lost
# key means a new app listing.
set -eu

KEY="${GOTRADE_KEYSTORE:-$HOME/.gotrade/gotrade-release.jks}"
ALIAS="${GOTRADE_KEY_ALIAS:-gotrade}"

if ! command -v keytool >/dev/null 2>&1; then
  echo "keytool was not found. Install Java first:"
  echo "  brew install openjdk"
  echo "then open a new terminal and run this again."
  exit 1
fi

if [ -e "$KEY" ]; then
  echo "A key already exists at $KEY — not overwriting it."
  echo "Every release must be signed with the same key."
  exit 1
fi

mkdir -p "$(dirname "$KEY")"
chmod 700 "$(dirname "$KEY")"
keytool -genkeypair -v \
  -keystore "$KEY" \
  -alias "$ALIAS" \
  -keyalg RSA -keysize 4096 \
  -validity 10000 \
  -dname "CN=gotrade.io, O=gotrade.io"
chmod 600 "$KEY"
echo
echo "Created $KEY (alias $ALIAS). Back it up, with its password, now."
