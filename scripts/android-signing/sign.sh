#!/bin/sh
# Signs an APK with gotrade.io's private key and checks the result.
#
#   sh sign.sh gotrade-1.5.1.apk      → gotrade-1.5.1-signed.apk
#
# The APKs built for you are signed with Android's public debug key, which
# anyone can use. This replaces that signature with yours. apksigner asks for
# the key's password; nothing is stored.
#
# A phone with a debug-signed build installed must uninstall it once before
# installing a build signed with this key: Android refuses an update whose
# signer changed.
set -eu

HERE="$(cd "$(dirname "$0")" && pwd)"
KEY="${GOTRADE_KEYSTORE:-$HOME/.gotrade/gotrade-release.jks}"
ALIAS="${GOTRADE_KEY_ALIAS:-gotrade}"
SIGNER="${APKSIGNER_JAR:-$HERE/apksigner.jar}"

[ $# -eq 1 ] || { echo "usage: sh sign.sh <file.apk>"; exit 1; }
IN="$1"
OUT="${IN%.apk}-signed.apk"

command -v java >/dev/null 2>&1 || { echo "Java was not found: brew install openjdk"; exit 1; }
[ -f "$SIGNER" ] || { echo "apksigner.jar is not next to this script ($SIGNER)."; exit 1; }
[ -f "$KEY" ] || { echo "No key at $KEY. Run make-key.sh first."; exit 1; }
[ -f "$IN" ] || { echo "No such file: $IN"; exit 1; }

java -jar "$SIGNER" sign \
  --ks "$KEY" --ks-key-alias "$ALIAS" \
  ${GOTRADE_KS_PASS:+--ks-pass "env:GOTRADE_KS_PASS"} \
  --out "$OUT" "$IN"

# Refuse to call it done unless Android would accept it.
java -jar "$SIGNER" verify --print-certs "$OUT" | grep -E "Signer #1 certificate (DN|SHA-256)"
echo
echo "Signed: $OUT"
