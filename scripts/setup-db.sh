#!/bin/bash
# Creates Longhand's database, its limited login and .env.local.
# Safe to run again: it never drops anything and never changes an existing .env.local.
set -euo pipefail

cd "$(dirname "$0")/.."
BIN=/opt/homebrew/opt/postgresql@17/bin
ENV_FILE=.env.local
APP_ROLE=longhand_app

# Settings left over from another project must not send this to another server.
for name in ${!PG@}; do unset "$name"; done

# Always this Mac's own server, over its local socket, as the Mac user.
sql() {
  local database=$1
  shift
  "$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h /tmp -p 5432 -U "$(id -un)" -d "$database" "$@"
}
ask() { sql postgres -At -c "$1"; }
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n 1 | sed -e 's/^"//' -e 's/"$//'; }

if ! ask 'SELECT 1' >/dev/null; then
  echo "Postgres is not answering. Start it with: brew services start postgresql@17" >&2
  exit 1
fi
case "$(ask 'SHOW server_version_num')" in
  17????) ;;
  *)
    echo "Longhand needs Postgres 17, but another version is answering on port 5432. Nothing was changed." >&2
    exit 1
    ;;
esac
if [ "$(ask 'SELECT rolsuper FROM pg_roles WHERE rolname = current_user')" != t ]; then
  echo "Your Mac user is not an administrator of this Postgres server, so setup cannot continue." >&2
  exit 1
fi

has_env=no
if [ -e "$ENV_FILE" ] || [ -L "$ENV_FILE" ]; then has_env=yes; fi
has_role=$(ask "SELECT count(*) FROM pg_roles WHERE rolname = '$APP_ROLE'")

if [ "$has_env" = yes ]; then
  # The login must match the settings file, so take the password from there.
  password=$(env_value DATABASE_URL | sed -n "s|^postgresql://$APP_ROLE:\([0-9a-f]*\)@.*|\1|p")
  data_dir=$(env_value DATA_DIR)
  if [ "$has_role" = 0 ] && [ -z "$password" ]; then
    echo "$ENV_FILE exists, but its DATABASE_URL was not written by this script." >&2
    echo "Move that file somewhere safe and run this again." >&2
    exit 1
  fi
else
  password=$(openssl rand -hex 32)
  data_dir="$HOME/Library/Application Support/Longhand"
fi

echo "This will set up Longhand on this Mac's Postgres server:"
owner=$(ask "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'longhand'")
if [ -z "$owner" ]; then
  echo "  - create the database longhand"
elif [ "$owner" = "$(id -un)" ]; then
  echo "  - keep the existing database longhand and set its access rules"
else
  echo "The database longhand belongs to $owner, not to you. Nothing was changed." >&2
  exit 1
fi
if [ "$has_role" = 0 ]; then
  echo "  - create the login $APP_ROLE, which can only read and change rows in that database"
elif [ "$has_env" = no ]; then
  echo "  - give the existing login $APP_ROLE a new password, because $ENV_FILE is missing"
else
  echo "  - keep the existing login $APP_ROLE and its password"
fi
if [ "$has_env" = no ]; then
  echo "  - write new secrets to $ENV_FILE, readable only by you"
else
  echo "  - leave $ENV_FILE as it is"
fi
if [ -z "$data_dir" ]; then
  echo "  - skip the images folder, because $ENV_FILE has no DATA_DIR"
elif [ -d "$data_dir" ]; then
  echo "  - keep the existing images folder $data_dir"
else
  echo "  - create the images folder $data_dir"
fi
echo "No other project's database is touched."
read -r -p "Continue? [y/N] " answer
case "$answer" in
  y | Y) ;;
  *)
    echo "Nothing was changed."
    exit 0
    ;;
esac

new_env=
trap 'if [ -n "$new_env" ]; then rm -f "$new_env"; fi' EXIT
if [ "$has_env" = no ]; then
  umask 077
  new_env=$(mktemp "$ENV_FILE.XXXXXX")
  cat >"$new_env" <<EOF
DATABASE_URL=postgresql://$APP_ROLE:$password@127.0.0.1:5432/longhand
APP_ORIGIN=http://longhand.localhost:3210
AUTH_SECRET=$(openssl rand -hex 32)
SETUP_CODE=$(openssl rand -hex 16)
DATA_DIR="$data_dir"
EOF
fi

# The password goes through a pipe from a shell builtin: never an argument, and kept out of the server's log.
limits="LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
quiet="SET log_statement = 'none'; SET log_min_duration_statement = -1; SET log_min_error_statement = 'panic'; SET password_encryption = 'scram-sha-256';"
if [ "$has_role" = 0 ]; then
  printf "%s CREATE ROLE %s %s PASSWORD '%s';\n" "$quiet" "$APP_ROLE" "$limits" "$password" | sql postgres
  echo "Created the login $APP_ROLE."
elif [ "$has_env" = no ]; then
  printf "%s ALTER ROLE %s %s PASSWORD '%s';\n" "$quiet" "$APP_ROLE" "$limits" "$password" | sql postgres
  echo "Gave the login $APP_ROLE a new password."
else
  sql postgres -c "ALTER ROLE $APP_ROLE $limits"
  echo "Skipped creating the login $APP_ROLE: it exists."
fi

# Only now, so that a run that stops early never leaves settings that do not match the login.
if [ "$has_env" = no ]; then
  # -n: never replace a file that appeared in the meantime.
  mv -n "$new_env" "$ENV_FILE"
  if [ -e "$new_env" ]; then
    echo "$ENV_FILE appeared while this was running, so it was left alone. Run this again." >&2
    exit 1
  fi
  new_env=
  echo "Wrote $ENV_FILE."
else
  echo "Skipped $ENV_FILE: it exists."
fi

if [ -z "$owner" ]; then
  sql postgres -c "CREATE DATABASE longhand TEMPLATE template0 ENCODING 'UTF8'"
  echo "Created the database longhand."
else
  echo "Skipped creating the database longhand: it exists."
fi
sql longhand -f scripts/lib/grants.sql
echo "Set its access rules."

if [ -n "$data_dir" ] && [ ! -d "$data_dir" ]; then
  mkdir -p "$data_dir"
  chmod 700 "$data_dir"
  echo "Created the images folder."
fi

hba_file=$(ask 'SHOW hba_file')
if [ "$(ask "SELECT count(*) FROM pg_hba_file_rules WHERE auth_method = 'trust'")" != 0 ]; then
  cat <<EOF

WARNING: this Postgres server does not ask for passwords ("trust").
Any program on this Mac can read your manuscripts, and every other database on
this server, without a password. The login created here cannot prevent that.
The setting is in: $hba_file
It was not changed, because other projects use the same server. See "Make
Postgres ask for a password" in docs/RUN-LOCALLY.md.
EOF
fi

reachable=$(ask "SELECT string_agg(datname, ', ' ORDER BY datname) FROM pg_database WHERE datallowconn AND datname NOT LIKE 'longhand%' AND has_database_privilege('$APP_ROLE', datname, 'CONNECT')")
if [ -n "$reachable" ]; then
  cat <<EOF

NOTE: Postgres lets every login connect to databases that were not closed off,
so $APP_ROLE can still connect to: $reachable
It has been given no rights to the tables there. Those databases belong to other
projects, so they were not changed. docs/RUN-LOCALLY.md shows how to
block this completely.
EOF
fi

cat <<EOF

Done. Next:
  1. npx tsx scripts/migrate.ts
  2. Open $PWD/$ENV_FILE to find SETUP_CODE. You need it once, to create your account.
EOF
