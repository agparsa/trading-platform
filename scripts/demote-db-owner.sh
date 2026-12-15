#!/usr/bin/env bash
# Takes SUPERUSER away from the role the platform connects as.
#
#   ./scripts/demote-db-owner.sh            # dry run: checks, prints the plan, changes nothing
#   ./scripts/demote-db-owner.sh --apply    # does it, then verifies
#
# Why. The postgres image makes POSTGRES_USER a superuser, and the platform
# connects as that role for migrations, backups and `withoutTenantScope` work.
# Nothing it does needs superuser (proved on 10 Dec 2026: every migration, the
# full test suite, `db:roles`, a backup and a restore rehearsal all pass with an
# owner that is NOSUPERUSER). A superuser connection can do far more than read
# and write the platform's tables — `COPY … TO PROGRAM` runs shell commands on
# the database host — so a mistake on that path would cost far more than it has
# to. See docs/multi-tenancy.md, "The owner is not a superuser".
#
# What it does, in this order:
#
#   1. a break-glass superuser, `tp_admin`, with LOGIN and NO password. The
#      image authenticates local-socket connections by trust and network ones by
#      password, so this role can be used only from inside the container
#      (`docker compose exec postgres psql -U tp_admin`) and never over the
#      network. Without it, demoting the last superuser would leave nobody who
#      could undo it short of single-user mode.
#   2. ADMIN OPTION on the tenant role for the owner. PostgreSQL 16 lets a
#      CREATEROLE role alter only roles it holds ADMIN OPTION on, and the
#      tenant role was created by the owner while it was a superuser, which
#      grants nothing back. Without this, `db:roles` and the upgrade's step 7
#      would be refused. INHERIT FALSE and SET FALSE: the owner may manage the
#      role, not act as it or gain its privileges.
#   3. pg_monitor for the owner, so statistics views stay readable.
#   4. ALTER ROLE <owner> NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE.
#      CREATEDB for the restore rehearsal, CREATEROLE for `db:roles`.
#
# Undo, from the host:
#   docker compose … exec -T postgres psql -U tp_admin -d <db> -c 'ALTER ROLE <owner> SUPERUSER'
#
# Idempotent: every step checks before it acts.
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.prod.yml -f docker-compose.cpanel.yml --env-file .env.production)
ENV_FILE=.env.production
APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

say()  { printf '\n\033[1m==> %s\033[0m\n' "$1"; }
warn() { printf '\033[33m    %s\033[0m\n' "$1"; }
die()  { printf '\n\033[31m%s\033[0m\n' "$1" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die "$ENV_FILE not found; run this from the deployment directory."
OWNER=$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | cut -d= -f2- || true)
DB=$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | cut -d= -f2- || true)
OWNER=${OWNER:-trading}
DB=${DB:-trading_platform}
TENANT_ROLE=${DATABASE_TENANT_ROLE:-trading_app}
BREAK_GLASS=tp_admin
IDENT='^[a-z_][a-z0-9_]*$'
for name in "$OWNER" "$DB" "$TENANT_ROLE"; do
  [[ "$name" =~ $IDENT ]] || die "Refusing an identifier that would need quoting: $name"
done

# As whoever is a superuser right now: the owner before, the break-glass role after.
q() { "${COMPOSE[@]}" exec -T postgres psql -U "$1" -d "$DB" -v ON_ERROR_STOP=1 -tAc "$2"; }

say "Where things stand"
owner_super=$(q "$OWNER" "SELECT rolsuper FROM pg_roles WHERE rolname = '$OWNER'")
bg_exists=$(q "$OWNER" "SELECT count(*) FROM pg_roles WHERE rolname = '$BREAK_GLASS' AND rolsuper")
tenant_exists=$(q "$OWNER" "SELECT count(*) FROM pg_roles WHERE rolname = '$TENANT_ROLE'")
echo "    owner $OWNER superuser: $owner_super"
echo "    break-glass $BREAK_GLASS present: $bg_exists"
echo "    tenant role $TENANT_ROLE present: $tenant_exists"

if [ "$owner_super" = "f" ]; then
  echo "    Already done: $OWNER is not a superuser."
  exit 0
fi

# The role initdb created (OID 10) cannot lose SUPERUSER: PostgreSQL refuses
# with "The bootstrap user must have the SUPERUSER attribute". The postgres
# image makes POSTGRES_USER that role, so on a stock deployment the owner can
# only stop being a superuser by the platform moving to a different owner role
# — a configuration change (new DATABASE_URL, ownership moved, containers
# restarted), not something this script does. Found on devopss.ir on 10 Dec
# 2026, where steps 1–3 had run before step 4 was refused; this check now stops
# before anything is changed.
owner_oid=$(q "$OWNER" "SELECT oid FROM pg_roles WHERE rolname = '$OWNER'")
if [ "$owner_oid" = "10" ]; then
  die "$OWNER is the bootstrap superuser (OID 10), which PostgreSQL will not demote. Moving the platform to a separate owner role is a planned change; see docs/multi-tenancy.md §8b."
fi

# Local-socket trust is what makes a password-less break-glass role usable from
# inside the container and unusable from outside it. Checked, not assumed.
hba_local=$(q "$OWNER" "SELECT count(*) FROM pg_hba_file_rules WHERE type = 'local' AND auth_method = 'trust'")
# The image's own defaults trust the container's loopback (127.0.0.1 and ::1),
# which only a process inside the container can reach; any other trusted
# network address would make a password-less superuser reachable.
hba_net_trust=$(q "$OWNER" "SELECT count(*) FROM pg_hba_file_rules WHERE type LIKE 'host%' AND auth_method = 'trust' AND address NOT IN ('127.0.0.1', '::1')")
echo "    local-socket trust rules: $hba_local; trusted non-loopback network rules: $hba_net_trust"
[ "$hba_local" -ge 1 ] || die "No local trust rule: a password-less break-glass role could not log in. Stopping."
[ "$hba_net_trust" = "0" ] || die "A non-loopback network rule trusts without a password: a password-less superuser would be reachable. Stopping."

say "The plan"
echo "    1. CREATE ROLE $BREAK_GLASS LOGIN SUPERUSER (no password; local socket only)"
[ "$tenant_exists" = "1" ] && echo "    2. GRANT $TENANT_ROLE TO $OWNER WITH ADMIN OPTION, INHERIT FALSE, SET FALSE"
echo "    3. GRANT pg_monitor TO $OWNER"
echo "    4. ALTER ROLE $OWNER NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE"

if ! $APPLY; then
  echo
  echo "    Dry run. Nothing changed. Take a backup, then run with --apply."
  exit 0
fi

say "Applying"
if [ "$bg_exists" = "0" ]; then
  q "$OWNER" "CREATE ROLE $BREAK_GLASS LOGIN SUPERUSER" >/dev/null
fi
# The break-glass role must work before the owner stops being able to fix things.
[ "$(q "$BREAK_GLASS" "SELECT rolsuper FROM pg_roles WHERE rolname = current_user")" = "t" ] \
  || die "$BREAK_GLASS cannot log in as a superuser; stopping before demoting anyone."
echo "    1. $BREAK_GLASS ready"

if [ "$tenant_exists" = "1" ]; then
  q "$BREAK_GLASS" "GRANT $TENANT_ROLE TO $OWNER WITH ADMIN OPTION, INHERIT FALSE, SET FALSE" >/dev/null
  echo "    2. $OWNER may administer $TENANT_ROLE"
fi
q "$BREAK_GLASS" "GRANT pg_monitor TO $OWNER" >/dev/null
echo "    3. pg_monitor granted"
q "$BREAK_GLASS" "ALTER ROLE $OWNER NOSUPERUSER NOBYPASSRLS CREATEDB CREATEROLE" >/dev/null
echo "    4. $OWNER demoted"

say "Verifying"
# ::int, because a boolean joined into text reads 'true'/'false', not psql's 't'/'f'.
attrs=$(q "$BREAK_GLASS" "SELECT rolsuper::int || ' ' || rolbypassrls::int || ' ' || rolcreatedb::int || ' ' || rolcreaterole::int FROM pg_roles WHERE rolname = '$OWNER'")
echo "    $OWNER super/bypassrls/createdb/createrole: $attrs"
[ "$attrs" = "0 0 1 1" ] || die "Unexpected attributes; undo with: ALTER ROLE $OWNER SUPERUSER (as $BREAK_GLASS)"
# The owner still owns and reads its tables, and still sees across tenants.
q "$OWNER" "SELECT count(*) FROM users" >/dev/null || die "The owner can no longer read users."
echo "    the owner reads its tables"
echo
echo "    Done. Check https://<host>/ready and run verify-production."
