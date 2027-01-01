#!/usr/bin/env bash
# Runs on the OVH server, from the app's folder (/docker/morningtelos-web). Pulls the newest images and restarts the
# containers whose image changed. Docker leaves the rest running.
# It also refreshes the website (morningtelos.com), so a push to main that changes site/ goes live too.
# GitHub Actions calls it over SSH on every push to main (.github/workflows/build-images.yml, job "deploy"), as
# "deploy-web.sh <commit>". By hand: ./deploy-web.sh, or ./deploy-web.sh <commit> to put the site on that commit.
#
# Something wrong with the new version? ./deploy-web.sh rollback puts the app back on the version that ran before it, in
# seconds, and ./deploy-web.sh rollback dry-run only says which one that is. From GitHub: gh workflow run rollback.yml
# (.github/workflows/rollback.yml). The website and the database stay as they are: database changes only add, so the
# earlier version still works with them. The next deploy ships main again, so undo the change there too.
#
# Setup, once, on the server:
#   1. Keep this file next to the app's compose file (docker-compose.yml, or web-compose.yml from this repo), with the
#      app's keys in a .env file in the same folder.
#   2. chmod +x deploy-web.sh
#   3. In the deploy user's ~/.ssh/authorized_keys, lock the CI key to this script and nothing else:
#        command="/path/to/deploy-web.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAA... github-deploy
set -euo pipefail

# Keys GitHub Actions sends on stdin (.github/workflows/build-images.yml), as NAME=value words. Only the names in
# GIVEN_NAMES are ever taken, and values are never printed. Read first, before anything else can take stdin.
# The workflow puts every key on one line that starts with MOLTSETS_API_KEY=, because an older copy of this script on
# the server reads stdin itself and hands that whole line on as GIVEN_MOLTSETS_KEY. A newer copy (below) gets the keys
# through GIVEN_KEYS, or reads stdin itself when the older copy on the server doesn't know to read it.
GIVEN_NAMES="MOLTSETS_API_KEY TELNYX_API_KEY TELNYX_FROM TELNYX_MESSAGING_PROFILE_ID TELNYX_PUBLIC_KEY TELEGRAM_BOT_TOKEN TELEGRAM_BOT_USERNAME TELEGRAM_WEBHOOK_SECRET DEEPGRAM_API_KEY COMPOSIO_AUTH_CONFIG_GOOGLEMEET STRIPE_SECRET_KEY SLACK_CLIENT_ID SLACK_CLIENT_SECRET SLACK_SIGNING_SECRET"
# Keys made on this server (web/scripts/emails.sh) and read from .env. GitHub never sends them.
SERVER_NAMES="CLARITIA_API_KEY CLARITIA_WEBHOOK_SECRET"
if [ -z "${GIVEN_KEYS:-}" ] && [ -n "${GIVEN_MOLTSETS_KEY:-}" ]; then
  GIVEN_KEYS="MOLTSETS_API_KEY=$GIVEN_MOLTSETS_KEY"
fi
if [ -z "${GIVEN_KEYS:-}" ] && [ ! -t 0 ]; then
  while IFS= read -r -t 5 line || [ -n "${line:-}" ]; do
    GIVEN_KEYS="${GIVEN_KEYS:-} $line"
    line=""
  done || true
fi
export GIVEN_KEYS="${GIVEN_KEYS:-}"
unset GIVEN_MOLTSETS_KEY
# "rollback" and "dry-run", typed by hand or sent over SSH.
ROLLBACK="" DRY_RUN=""
for word in ${SSH_ORIGINAL_COMMAND:-} "$@"; do
  case "$word" in rollback) ROLLBACK=1 ;; dry-run) DRY_RUN=1 ;; esac
done
# Nothing has been restarted yet when this runs.
stop_deploy() {
  echo "deploy: STOPPED. $1" >&2
  echo "deploy: the new version was not started. The one that was running still is." >&2
  exit 1
}
# The value GitHub gave for one name, or nothing. Words are split on spaces only, never expanded.
given() {
  local word words
  [ -n "$GIVEN_KEYS" ] || return 0
  read -r -a words <<< "$GIVEN_KEYS"
  for word in "${words[@]}"; do
    case "$word" in "$1="?*) printf '%s' "${word#"$1"=}"; return 0 ;; esac
  done
  return 0
}

SELF=$(readlink -f "$0")
# A newer copy of this script, run from a temp file (below), works in the app's folder all the same.
cd "${DEPLOY_DIR:-$(dirname "$SELF")}"
[ -n "${DEPLOY_TMP:-}" ] && trap 'rm -f "$DEPLOY_TMP"' EXIT
if [ -f docker-compose.yml ]; then FILE=docker-compose.yml; else FILE=web-compose.yml; fi
COMPOSE=(docker compose -f "$FILE")
# The app's service in the compose file: the first one that uses the morningtelos-web image.
SERVICE=$(awk '/^  [A-Za-z0-9_.-]+:[[:space:]]*$/{svc=$1; sub(":","",svc)} /^    image:.*morningtelos-web/{print svc; exit}' "$FILE")

# The app reads its keys from .env. Without them the restarted app would come up with every key empty, so stop here.
if [ ! -f .env ]; then
  echo "deploy: no .env next to $FILE. Put the app's keys there first." >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
. ./.env
set +a
if [ -z "${SUPABASE_URL:-}" ]; then
  echo "deploy: SUPABASE_URL is empty in .env. Not restarting the app." >&2
  exit 1
fi

if [ -z "$SERVICE" ]; then
  echo "deploy: no service in $FILE uses the morningtelos-web image. Not restarting the app." >&2
  exit 1
fi
# The compose file on the server may be older than this repo's and miss the keys GitHub sends, and the deploy user
# can't edit it. So a small file of its own (KEYS_OVERRIDE) goes on top, passing each of GIVEN_NAMES and SERVER_NAMES to the app from
# this script's environment, like web-compose.yml does. It holds names only, never a value. It also gives the app time to
# finish what it's doing when it's stopped, and with "backup" as $2, gives the backup service what it needs to copy
# uploaded files and the Activepieces database. A compose file with no memory limit of its own also gets the app's memory
# and log limits from web-compose.yml (LIMITS).
BACKUP_NAMES="SUPABASE_URL SUPABASE_SECRET_KEY ACTIVEPIECES_URL AP_POSTGRES_PASSWORD"
LIMITS=1
grep -Eq '^    mem_limit:' "$FILE" && LIMITS=""
write_keys_override() {
  local name
  { echo "# Written by deploy-web.sh on every deploy. It passes the keys GitHub sends to the app. Names only."
    echo "services:"
    echo "  $SERVICE:"
    echo "    stop_grace_period: 30s"
    if [ -n "$LIMITS" ]; then
      echo "    mem_limit: 4g"
      echo '    logging: { driver: json-file, options: { max-size: "10m", max-file: "5" } }'
    fi
    echo "    environment:"
    for name in $GIVEN_NAMES $SERVER_NAMES; do printf '      %s: ${%s:-}\n' "$name" "$name"; done
    if [ "${2:-}" = backup ]; then
      echo "  backup:"
      echo "    networks: [automations]"
      echo "    extra_hosts: [\"db.morningtelos.com:host-gateway\"]"
      echo "    environment:"
      for name in $BACKUP_NAMES; do printf '      %s: ${%s:-}\n' "$name" "$name"; done
    fi
  } > "$1"
}
KEYS_OVERRIDE=${KEYS_OVERRIDE:-$HOME/.morningtelos/keys-override.yml}
mkdir -p "$(dirname "$KEYS_OVERRIDE")" 2>/dev/null || true
if ! write_keys_override "$KEYS_OVERRIDE" 2>/dev/null; then
  KEYS_OVERRIDE=$(mktemp --suffix=-keys-override.yml)
  write_keys_override "$KEYS_OVERRIDE"
fi
COMPOSE+=(-f "$KEYS_OVERRIDE")
# A compose file that sets its limits another way can't take these as well, so it keeps its own.
if [ -n "$LIMITS" ] && ! "${COMPOSE[@]}" config -q >/dev/null 2>&1; then
  LIMITS=""
  write_keys_override "$KEYS_OVERRIDE"
fi
if grep -Eq '^  backup:[[:space:]]*$' "$FILE"; then
  write_keys_override "$KEYS_OVERRIDE" backup
  # A compose file without the automations network can't take that part. The app matters more, so go on without it.
  if ! "${COMPOSE[@]}" config -q >/dev/null 2>&1; then
    echo "deploy: $FILE is too old for the backup's file and Activepieces settings. Copy deploy/web-compose.yml over it." >&2
    write_keys_override "$KEYS_OVERRIDE"
  fi
fi
# The app's image, as the compose file names it, to run the update with.
IMAGE=$(awk -v svc="$SERVICE" '/^  [A-Za-z0-9_.-]+:[[:space:]]*$/{cur=$1; sub(":","",cur)} cur==svc && /^    image:/{print $2; exit}' "$FILE")

# Pulled already when an older copy of this script handed over to this one.
if [ -z "${DEPLOY_TMP:-}" ] && [ -z "$ROLLBACK" ]; then
  echo "deploy: pulling images"
  "${COMPOSE[@]}" pull
fi

# This script keeps itself current: every new image carries the newest copy (deploy-web.sh). If it differs from this
# one, run that one instead, so a change to the deploy needs nothing done on the server. The copy on disk is replaced
# too when this user may write it.
if [ -z "${DEPLOY_TMP:-}" ] && [ -z "$ROLLBACK" ] && [ -n "$IMAGE" ]; then
  NEW=$(mktemp)
  if docker run --rm --entrypoint cat "$IMAGE" deploy-web.sh > "$NEW" 2>/dev/null && head -n 1 "$NEW" | grep -q '^#!' && ! cmp -s "$NEW" "$SELF"; then
    cp "$NEW" "$SELF" 2>/dev/null || true
    echo "deploy: running the newest deploy script"
    DEPLOY_TMP="$NEW" DEPLOY_DIR="$PWD" exec bash "$NEW" "$@"
  fi
  rm -f "$NEW"
fi

# The image the app ran before this deploy stays on the server under this name, for a rollback.
PREVIOUS="${IMAGE%:*}:previous"
keep_previous() {
  local app running newest
  app=$("${COMPOSE[@]}" ps -q "$SERVICE" 2>/dev/null | head -n 1)
  [ -n "$app" ] || return 0
  running=$(docker inspect -f '{{.Image}}' "$app" 2>/dev/null) || return 0
  newest=$(docker image inspect -f '{{.Id}}' "$IMAGE" 2>/dev/null) || return 0
  [ -n "$running" ] && [ "$running" != "$newest" ] || return 0
  docker tag "$running" "$PREVIOUS" && echo "deploy: kept the running version for a rollback" || true
}
commit_of() { docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null | sed -n 's/^GIT_COMMIT=//p' | head -n 1; }
roll_back() {
  local app commit file
  if ! docker image inspect -f '{{.Id}}' "$PREVIOUS" >/dev/null 2>&1; then
    echo "deploy: there's no earlier version on this server yet. Each deploy of a new version keeps the one before it." >&2
    return 1
  fi
  commit=$(commit_of "$PREVIOUS")
  app=$("${COMPOSE[@]}" ps -q "$SERVICE" 2>/dev/null | head -n 1)
  if [ -n "$app" ] && [ "$(docker inspect -f '{{.Image}}' "$app")" = "$(docker image inspect -f '{{.Id}}' "$PREVIOUS")" ]; then
    echo "deploy: the app already runs the earlier version, ${commit:-unknown commit}. Nothing to do."
    return 0
  fi
  if [ -n "$DRY_RUN" ]; then
    echo "deploy: a rollback would start ${commit:-unknown commit}. Nothing changed."
    return 0
  fi
  echo "deploy: going back to ${commit:-unknown commit}"
  file=$(mktemp --suffix=-rollback.yml)
  printf 'services:\n  %s:\n    image: %s\n    pull_policy: never\n' "$SERVICE" "$PREVIOUS" > "$file"
  "${COMPOSE[@]}" -f "$file" up -d --no-deps "$SERVICE"
  rm -f "$file"
  echo "deploy: done. The next deploy ships main again, so undo the change there too."
}

# New tables first, then the code that reads them. The new image runs scripts/migrate.mjs, which runs only the SQL
# files this database hasn't had yet. If that can't happen or fails, stop here: the old app keeps running on the old
# tables, and code that needs a new one never starts without it.
# The database is found here, with no setup: the Supabase Postgres container (image supabase/postgres) on the app's
# own Docker networks or on the Supabase stack's network (sb-morningtelos, or MIGRATE_DB_NETWORK in .env), with the
# password that container was started with. The update runs on that network, as Supabase's admin role (or
# MIGRATE_DB_USER). MIGRATE_DATABASE_URL in .env overrides all of it. The password goes to the update only, and is
# never printed.
DB_NETWORK=${MIGRATE_DB_NETWORK:-sb-morningtelos}
find_db() {
  local app nets net c found=""
  app=$("${COMPOSE[@]}" ps -q "$SERVICE" 2>/dev/null | head -n 1)
  nets="$DB_NETWORK"
  [ -n "$app" ] && nets="$nets $(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$app")"
  for net in $nets; do
    docker network inspect "$net" >/dev/null 2>&1 || continue
    for c in $(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$net"); do
      case "$(docker inspect -f '{{.Config.Image}}' "$c")" in
        supabase/postgres:*) case " $found " in *" $c@"*) ;; *) found="$found${found:+ }$c@$net" ;; esac ;;
      esac
    done
  done
  echo "$found"
}

update_database() {
  local db
  if [ -n "${MIGRATE_DATABASE_URL:-}" ]; then
    echo "deploy: updating the database"
    "${COMPOSE[@]}" run --rm --no-deps -e MIGRATE_DATABASE_URL "$SERVICE" node scripts/migrate.mjs ||
      stop_deploy "The database update failed (see above)."
    return 0
  fi
  db=$(find_db)
  [ -n "$db" ] || stop_deploy "Couldn't find the app's database: no supabase/postgres container on its network or on $DB_NETWORK. Is it running? If it's on another network, set MIGRATE_DB_NETWORK in .env, or set MIGRATE_DATABASE_URL to point at it."
  [ "${db// /}" = "$db" ] || stop_deploy "Found more than one database ($db). Set MIGRATE_DATABASE_URL in .env to say which one is the app's."
  PGHOST=${db%@*} PGPORT=5432 PGDATABASE=postgres
  PGPASSWORD=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$PGHOST" | sed -n 's/^POSTGRES_PASSWORD=//p' | head -n 1)
  export PGHOST PGPORT PGDATABASE PGPASSWORD
  [ -n "$PGPASSWORD" ] || stop_deploy "Found the database $PGHOST but not its password. Set MIGRATE_DATABASE_URL in .env."
  echo "deploy: updating the database"
  migrate() { docker run --rm --network "${db#*@}" -e PGHOST -e PGPORT -e PGDATABASE -e PGPASSWORD -e PGUSER="$1" "$IMAGE" node scripts/migrate.mjs; }
  if [ -n "${MIGRATE_DB_USER:-}" ]; then
    migrate "$MIGRATE_DB_USER" || stop_deploy "The database update failed as $MIGRATE_DB_USER (see above)."
  else
    # Supabase's admin role first; an older stack's postgres role if that sign-in is refused.
    migrate supabase_admin || migrate postgres || stop_deploy "The database update failed (see above)."
  fi
}
[ -n "$ROLLBACK" ] || update_database
# Stripe. A key from GitHub (secret STRIPE_SECRET_KEY, through take_given_keys) wins: that's Morning Telos's own account.
# When there is none and this app's .env has no Stripe key, take it from another app on this server that has one: the old app
# (service "app" in the website's compose project, docker-compose.yml) first, then Arrowsterr's or Omniscient's web app,
# which use the same Stripe account. Each app's webhook skips subscriptions that aren't its own, and Morning Telos's
# prices have their own lookup keys (morningtelos_*), so sharing the account mixes nothing up.
# Another app's webhook secret is never copied: it belongs to that app's URL.
# Then, with a key, scripts/stripe-setup.mjs in the new image makes the plans' prices and this app's webhook
# (APP_URL/api/billing/webhook) when Stripe lacks them. A new webhook's signing secret goes into .env as
# STRIPE_WEBHOOK_SECRET. Keys are never printed. If .env can't be written, they are still used for this run.
# A Stripe problem never stops the deploy.
# Where Stripe keys are saved when the deploy user can't write .env: a file of its own, like the site override below.
# The Stripe key there only fills a key .env leaves empty. The webhook's id and secret there always win: the setup below
# made that webhook, and an older secret in .env can't belong to it. Without this file, every deploy would copy the key
# again and replace the webhook, so its secret would change each time.
STRIPE_ENV=${STRIPE_ENV:-$HOME/.morningtelos/stripe.env}
saved_stripe() { sed -n "s/^$1=//p" "$STRIPE_ENV" | head -n 1; }
load_saved_stripe() {
  local value id secret name
  [ -r "$STRIPE_ENV" ] || return 0
  value=$(saved_stripe STRIPE_SECRET_KEY)
  [ -z "${STRIPE_SECRET_KEY:-}" ] && [ -n "$value" ] && export "STRIPE_SECRET_KEY=$value"
  id=$(saved_stripe STRIPE_WEBHOOK_ID)
  secret=$(saved_stripe STRIPE_WEBHOOK_SECRET)
  if [ -n "$id" ] && [ -n "$secret" ]; then export "STRIPE_WEBHOOK_ID=$id" "STRIPE_WEBHOOK_SECRET=$secret"; fi
  # Keys GitHub sent on an earlier deploy, saved here when .env couldn't be written. They fill only keys .env leaves
  # empty. A value GitHub sends on this deploy wins over both (take_given_keys).
  for name in $GIVEN_NAMES; do
    value=$(saved_stripe "$name")
    [ -z "${!name:-}" ] && [ -n "$value" ] && export "$name=$value"
  done
  return 0
}
# Saves one key: in .env when the deploy user may write it, otherwise in STRIPE_ENV (only the deploy user can read it).
save_env() {
  local name=$1 value=$2
  export "$name=$value"
  if { grep -v "^$name=" .env; printf '%s=%s\n' "$name" "$value"; } 2>/dev/null > .env.new && cat .env.new 2>/dev/null > .env; then
    rm -f .env.new
    echo "deploy: saved $name in .env"
    return 0
  fi
  rm -f .env.new 2>/dev/null
  if mkdir -p "$(dirname "$STRIPE_ENV")" 2>/dev/null && (umask 077; { grep -v "^$name=" "$STRIPE_ENV" 2>/dev/null; printf '%s=%s\n' "$name" "$value"; } > "$STRIPE_ENV.new") 2>/dev/null && mv "$STRIPE_ENV.new" "$STRIPE_ENV" 2>/dev/null; then
    echo "deploy: saved $name in $STRIPE_ENV (couldn't write .env)"
  else
    rm -f "$STRIPE_ENV.new" 2>/dev/null
    echo "deploy: using $name for this run only (couldn't write .env or $STRIPE_ENV)" >&2
  fi
}
# Containers that may hold a Stripe key, best first: the old app, then the sibling apps' web containers.
stripe_sources() {
  local site project c
  site=$(docker ps -aq --filter "label=traefik.http.routers.morningtelos.rule" | head -n 1)
  if [ -n "$site" ]; then
    project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$site")
    docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=app" | head -n 1
  fi
  for c in $(docker ps -q); do
    case "$(docker inspect -f '{{.Config.Image}}' "$c")" in
      *arrowsterr-web*|*omniscient-web*) echo "$c" ;;
    esac
  done
}
copy_stripe_key() {
  local c value name
  [ -z "${STRIPE_SECRET_KEY:-}" ] || return 0
  for c in $(stripe_sources); do
    value=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" | sed -n 's/^STRIPE_SECRET_KEY=//p' | head -n 1)
    [[ "$value" =~ ^(sk|rk)_live_[A-Za-z0-9]+$ ]] || continue
    name=$(docker inspect -f '{{.Name}}' "$c")
    echo "deploy: copying the live Stripe key from ${name#/}"
    save_env STRIPE_SECRET_KEY "$value"
    return 0
  done
  echo "deploy: no live Stripe key in .env or in the other apps on this server. Payments stay off." >&2
}
# MoltSets (Midas's lead search). When this app's .env has no MOLTSETS_API_KEY, take it from Omniscient's web app on
# this server, which uses the same MoltSets account. The key is never printed. Without one, lead search stays off.
# A key from GitHub (secret MOLTSETS_API_KEY, through take_given_keys) wins over both.
copy_moltsets_key() {
  local c value name
  [ -z "${MOLTSETS_API_KEY:-}" ] || return 0
  for c in $(docker ps -q); do
    case "$(docker inspect -f '{{.Config.Image}}' "$c")" in
      *omniscient-web*) ;;
      *) continue ;;
    esac
    value=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$c" | sed -n 's/^MOLTSETS_API_KEY=//p' | head -n 1)
    [[ "$value" =~ ^[A-Za-z0-9_-]{16,}$ ]] || continue
    name=$(docker inspect -f '{{.Name}}' "$c")
    echo "deploy: copying the MoltSets key from ${name#/}"
    save_env MOLTSETS_API_KEY "$value"
    return 0
  done
  echo "deploy: no MoltSets key in .env or in Omniscient on this server. Lead search stays off." >&2
}
# Keys from GitHub secrets (GIVEN_NAMES). Each one GitHub sent that differs from what this server has is saved, so
# changing a secret changes the key here. An empty secret changes nothing. Only names and counts are printed.
# A value is taken only when it has characters a key can have, since .env is read by the shell.
SAFE_VALUE='^[A-Za-z0-9+/=_.:@-]+$'
take_given_keys() {
  local name value
  for name in $GIVEN_NAMES; do
    value=$(given "$name")
    [ -n "$value" ] || continue
    if ! [[ "$value" =~ $SAFE_VALUE ]]; then
      echo "deploy: skipping $name from GitHub: it has characters a key can't have" >&2
      continue
    fi
    # A publishable or test key pasted by mistake would stop real payments, so only a live secret key replaces ours.
    if [ "$name" = STRIPE_SECRET_KEY ] && ! [[ "$value" =~ ^(sk|rk)_live_[A-Za-z0-9]+$ ]]; then
      echo "deploy: skipping $name from GitHub: it isn't a live secret key (sk_live_ or rk_live_)" >&2
      continue
    fi
    [ "$value" = "${!name:-}" ] && continue
    echo "deploy: using $name from GitHub"
    save_env "$name" "$value"
  done
  return 0
}
setup_stripe() {
  local out id secret
  [ -n "${STRIPE_SECRET_KEY:-}" ] && [ -n "$IMAGE" ] || return 0
  echo "deploy: checking Stripe prices and webhook"
  # The saved webhook counts only with its secret.
  if ! out=$(docker run --rm --entrypoint node -e STRIPE_SECRET_KEY -e WEBHOOK_ID="${STRIPE_WEBHOOK_SECRET:+${STRIPE_WEBHOOK_ID:-}}" \
      -e WEBHOOK_URL="${APP_URL:-https://chat.morningtelos.com}/api/billing/webhook" "$IMAGE" scripts/stripe-setup.mjs 2>&1); then
    printf '%s\n' "$out" | grep -v '^STRIPE_WEBHOOK_' | sed 's/^/deploy: stripe: /' >&2
    echo "deploy: Stripe setup failed. Deploying anyway." >&2
    return 0
  fi
  printf '%s\n' "$out" | grep -v '^STRIPE_WEBHOOK_' | sed 's/^/deploy: stripe: /'
  id=$(printf '%s\n' "$out" | sed -n 's/^STRIPE_WEBHOOK_ID=//p' | head -n 1)
  secret=$(printf '%s\n' "$out" | sed -n 's/^STRIPE_WEBHOOK_SECRET=//p' | head -n 1)
  if [[ "$id" =~ ^we_[A-Za-z0-9]+$ ]] && [[ "$secret" =~ ^whsec_[A-Za-z0-9]+$ ]]; then
    save_env STRIPE_WEBHOOK_ID "$id"
    save_env STRIPE_WEBHOOK_SECRET "$secret"
  fi
  return 0
}
# Telegram. With the bot token and the webhook secret set, point the bot at this app's /api/telegram/inbound with the
# secret (scripts/telegram-setup.mjs in the new image). Safe on every deploy: Telegram just saves the same address
# again. The token goes to the script through its environment, never a command line, and is never printed.
# A Telegram problem never stops the deploy.
setup_telegram() {
  local out
  [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_WEBHOOK_SECRET:-}" ] && [ -n "$IMAGE" ] || return 0
  echo "deploy: pointing the Telegram bot at the app"
  if ! out=$(docker run --rm --entrypoint node -e TELEGRAM_BOT_TOKEN -e TELEGRAM_BOT_USERNAME -e TELEGRAM_WEBHOOK_SECRET \
      -e WEBHOOK_URL="${APP_URL:-https://chat.morningtelos.com}/api/telegram/inbound" "$IMAGE" scripts/telegram-setup.mjs 2>&1); then
    printf '%s\n' "$out" | sed 's/^/deploy: telegram: /' >&2
    echo "deploy: Telegram setup failed. Deploying anyway." >&2
    return 0
  fi
  printf '%s\n' "$out" | sed 's/^/deploy: telegram: /'
  return 0
}
load_saved_stripe
if [ -n "$ROLLBACK" ]; then
  roll_back
  exit
fi
take_given_keys
copy_stripe_key
setup_stripe
copy_moltsets_key

keep_previous
echo "deploy: restarting what changed"
"${COMPOSE[@]}" up -d
# After the restart, so the bot points at an app that has the route.
setup_telegram

# The website: the nginx container that serves morningtelos.com, in its own compose project (docker-compose.yml from
# this repo). It downloads site/ from GitHub each time it starts, so a fresh container serves the newest site.
# The deploy user can't edit that project's compose file on the server, so this deploy adds a small file of its own on
# top (SITE_OVERRIDE) that sets the download to the exact commit being deployed. GitHub's cache then can't hand back an
# older copy, and a restart keeps that commit. The command below must match the web service in docker-compose.yml
# (web/tests/deploy.test.ts checks).
# The commit comes from GitHub Actions (ssh ... deploy-web.sh <commit>), or from the first argument by hand.
SITE_REF=refs/heads/main
for word in ${SSH_ORIGINAL_COMMAND:-} "$@"; do
  [[ "$word" =~ ^[0-9a-f]{40}$ ]] && SITE_REF=$word
done
SITE_FAILED=""
write_site_override() {
  cat > "$1" <<YAML
# Written by deploy-web.sh on every deploy. It sets which commit of site/ the website downloads.
services:
  web:
    command:
      - >-
        set -e;
        wget -qO /tmp/site.tgz https://codeload.github.com/dev-perceptric/morning-telos/tar.gz/$SITE_REF;
        mkdir -p /tmp/src && tar -xzf /tmp/site.tgz -C /tmp/src;
        rm -rf /usr/share/nginx/html/* && cp -r /tmp/src/*/site/. /usr/share/nginx/html/;
        cp /tmp/src/*/deploy/nginx.conf /etc/nginx/conf.d/default.conf;
        exec /docker-entrypoint.sh nginx -g 'daemon off;'
YAML
}
refresh_site() {
  local c dir project files file override args=()
  c=$(docker ps -aq --filter "label=traefik.http.routers.morningtelos.rule" | head -n 1)
  if [ -z "$c" ]; then
    echo "deploy: no website container (Traefik router morningtelos) on this server." >&2
    return 1
  fi
  dir=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$c")
  project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$c")
  files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$c")
  override=${SITE_OVERRIDE:-$HOME/.morningtelos/site-override.yml}
  mkdir -p "$(dirname "$override")" 2>/dev/null || true
  if ! write_site_override "$override" 2>/dev/null; then
    override=$(mktemp --suffix=-site-override.yml)
    write_site_override "$override"
  fi
  # The project's own files, without an override an earlier deploy added.
  IFS=, read -r -a list <<< "$files"
  for file in "${list[@]}"; do
    case "$file" in *site-override.yml) continue ;; esac
    [ -f "$file" ] && args+=(-f "$file")
  done
  if [ -z "$project" ] || [ -z "$dir" ] || [ "${#args[@]}" -eq 0 ]; then
    echo "deploy: the website's compose file isn't on this server. Restarting the container as it is." >&2
    docker restart "$c" >/dev/null
    return 0
  fi
  (cd "$dir" && docker compose -p "$project" "${args[@]}" -f "$override" up -d --no-deps --force-recreate web)
}
# The watchdog (deploy/watchdog.sh) runs next to the website and downloads its script when it starts. A restart gives it
# the newest one. It waits 4 minutes before its first look, so a deploy never sets it off.
restart_watchdog() {
  local site project c
  site=$(docker ps -aq --filter "label=traefik.http.routers.morningtelos.rule" | head -n 1)
  [ -n "$site" ] || return 0
  project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$site")
  c=$(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=watchdog" | head -n 1)
  if [ -n "$c" ]; then docker restart "$c" >/dev/null; else echo "deploy: no watchdog container, so nobody gets an email when the app is down." >&2; fi
}
echo "deploy: refreshing the website to $SITE_REF"
refresh_site || SITE_FAILED=1
restart_watchdog || echo "deploy: couldn't restart the watchdog" >&2

# Setup report: what the live app is missing, so a gap shows in every deploy's log. It only reads, never fails the
# deploy, and prints names and counts, never a value. This repo is public, so its Actions logs are too: errors are
# cut short and stripped of ids and emails.
setup_report() {
  local app name state empty="" set_count=0 sql
  app=$("${COMPOSE[@]}" ps -q "$SERVICE" 2>/dev/null | head -n 1)
  for name in $("${COMPOSE[@]}" config --services 2>/dev/null); do
    state=$(docker inspect -f '{{.State.Status}}' "$("${COMPOSE[@]}" ps -aq "$name" 2>/dev/null | head -n 1)" 2>/dev/null || echo "not created")
    echo "report: container $name: ${state:-not created}"
  done
  if [ -n "$app" ]; then
    while IFS= read -r line; do
      name=${line%%=*}
      [[ "$name" =~ ^[A-Z][A-Z0-9_]*$ ]] || continue
      case "$name" in PATH|HOME|HOSTNAME|NODE_VERSION|YARN_VERSION|NODE_ENV|PORT|NEXT_TELEMETRY_DISABLED|GIT_COMMIT) continue ;; esac
      if [ -n "${line#*=}" ]; then set_count=$((set_count + 1)); else empty="$empty $name"; fi
    done < <(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$app")
    echo "report: app keys set: $set_count"
    echo "report: app keys empty:${empty:- none}"
  fi
  app=$("${COMPOSE[@]}" ps -aq backup 2>/dev/null | head -n 1)
  if [ -n "$app" ]; then
    empty=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$app" | sed -n 's/^\([A-Z][A-Z0-9_]*\)=$/ \1/p' | tr -d '\n')
    echo "report: backup keys empty:${empty:- none}"
  fi
  [ -n "${PGHOST:-}" ] && [ -n "${PGPASSWORD:-}" ] || { echo "report: no database access, skipping its counts"; return 0; }
  sql=$(cat <<'SQL'
\pset footer off
\pset border 0
select 'workspaces by plan: ' || coalesce(string_agg(p || ' ' || n, ', ' order by p), 'none')
  from (select public.effective_plan(plan, status, trial_ends_at) p, count(*) n from public.workspaces group by 1) x;
select 'services: ' || coalesce(string_agg(product || ' ' || status || ' ' || n, ', ' order by product, status), 'none')
  from (select product, status, count(*) n from public.services group by 1, 2) x;
select 'service error: ' || product || ': ' || err || ' (' || count(*) || ')'
  from (select product, left(regexp_replace(regexp_replace(last_error, '[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', 'g'), '[^ ]+@[^ ]+', '<email>', 'g'), 140) err
        from public.services where status = 'failed' and last_error is not null) x group by product, err order by 1 limit 8;
select 'jobs, last 7 days: ' || coalesce(string_agg(kind || ' ' || done || '/' || total || ' done' || case when stuck > 0 then ', ' || stuck || ' gave up' else '' end, '; ' order by kind), 'none')
  from (select kind, count(*) total, count(done_at) done, count(*) filter (where done_at is null and attempts >= max_attempts) stuck
        from public.jobs where created_at > now() - interval '7 days' group by kind) x;
select 'job error: ' || kind || ': ' || err || ' (' || count(*) || ')'
  from (select kind, left(regexp_replace(regexp_replace(last_error, '[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', 'g'), '[^ ]+@[^ ]+', '<email>', 'g'), 140) err
        from public.jobs where created_at > now() - interval '7 days' and done_at is null and last_error is not null) x group by kind, err order by 1 limit 10;
select 'brand jobs waiting: ' || coalesce(string_agg(x, '; ' order by x), 'none')
  from (select kind || ' ' || coalesce(payload ->> 'product', '?') || ' due ' || to_char(run_at, 'YYYY-MM-DD')
               || case when attempts >= max_attempts then ' (gave up)' else '' end
               || case when workspace_id is null then ' (workspace deleted)' else '' end
               || case when exists (select 1 from public.services s where s.product = j.payload ->> 'product' and s.brand_id = j.payload ->> 'brand_id'
                                       and s.status not in ('removing', 'removed')) then ' (brand in use, will skip)' else '' end x
          from public.jobs j where kind in ('revoke_keys', 'remove_brand') and done_at is null) y;
select 'AI calls, last 7 days: ' || count(*) || ' in ' || count(distinct workspace_id) || ' workspaces, $' || round(coalesce(sum(cost_usd), 0)::numeric, 2)
  from public.ai_usage where created_at > now() - interval '7 days';
select 'social channels: ' || coalesce(string_agg(status || ' ' || n, ', '), 'none') from (select status, count(*) n from public.social_channels group by 1) x;
select 'connected apps: ' || coalesce(string_agg(toolkit || ' ' || status || ' ' || n, ', ' order by toolkit), 'none')
  from (select toolkit, status, count(*) n from public.app_connections group by 1, 2) x;
SQL
)
  for user in "${MIGRATE_DB_USER:-supabase_admin}" postgres; do
    if printf '%s\n' "$sql" | docker exec -i -e PGPASSWORD "$PGHOST" psql -h localhost -U "$user" -d postgres -X -q -t -A 2>/dev/null | sed '/^$/d; s/^/report: /'; then
      return 0
    fi
  done
  echo "report: couldn't read the database counts"
}
setup_report || echo "report: failed, skipping"

# Old images pile up with every build. Remove the ones nothing uses.
docker image prune -f >/dev/null
if [ -n "$SITE_FAILED" ]; then
  echo "deploy: the app is updated, but the website wasn't." >&2
  exit 1
fi
echo "deploy: done"
