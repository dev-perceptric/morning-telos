#!/usr/bin/env bash
# Sends Morning Telos's emails through Claritia, our own email service. Claritia runs on this server too, so this makes
# everything there: a workspace of its own, the sender, the sending domain, the key and the webhook. It lists the DNS
# records to add, waits until they're found, sends one email to try, and only then saves the key in the app's .env. The
# app takes it on its next deploy. Safe to stop and run again: it goes on where it was. On the server:
#   docker run --rm --entrypoint cat ghcr.io/dev-perceptric/morningtelos-web:latest scripts/emails.sh > emails.sh && bash emails.sh
#   bash emails.sh new-keys     replaces the key and the webhook secret
set -euo pipefail

main() {
  umask 077
  exec 7< "${EMAILS_ANSWERS:-/dev/tty}"
  site=${SITE:-https://chat.morningtelos.com}
  api=${CLARITIA_URL:-https://app.tryclaritia.com}
  env=${ENV_FILE:-/docker/morningtelos-web/.env}
  [ -f "$env" ] || stop "there's no $env. Run this again with ENV_FILE=/path/to/the/app/.env."
  [ -w "$env" ] || stop "this user can't write $env. Run this as one that can, for example with sudo."
  worker=$(container claritia-intel)
  [ -n "$worker" ] || stop "Claritia isn't running on this server (no claritia-intel container)."
  docker exec "$worker" test -f worker-intel/product.ts || stop "Claritia here is too old for this. Update it, then run this again."

  account=$(ask "Email you sign in to Claritia with")
  from=$(ask "Address the emails come from" meet@morningtelos.com)

  say "Setting up Claritia"
  shown=
  started=$SECONDS
  while :; do
    # A moment without an answer is no reason to stop waiting, but the first answer has to come.
    if ! told=$(docker exec "$worker" node worker-intel/product.ts connect "Morning Telos" "$account" "$from" 2>&1 7<&-); then
      [ -n "$shown" ] || stop "$(tail -n 1 <<< "$told")"
      told=
    fi
    [ "$(one ready)" != yes ] || break
    now=$(grep -P '^(record|error)\t' <<< "$told" || true)
    if [ -n "$now" ] && [ "$now" != "$shown" ]; then
      shown=$now
      records
    fi
    [ $((SECONDS - started)) -lt "${LIMIT:-7200}" ] || stop "the records weren't found within two hours. New ones can take a day. Run this again later: it goes on from here."
    sleep "${EVERY:-20}"
  done
  echo "Verified: $(one domain)"

  key=$(setting CLARITIA_API_KEY)
  secret=$(setting CLARITIA_WEBHOOK_SECRET)
  made=
  if [ -z "$key" ] || [ -z "$secret" ] || [ "${1:-}" = new-keys ]; then
    say "Making the key"
    told=$(docker exec "$worker" node worker-intel/product.ts keys "Morning Telos" "$account" "$site/api/email/events" 2>&1 7<&-) || stop "$(tail -n 1 <<< "$told")"
    key=$(one key)
    secret=$(one secret)
    [ -n "$key" ] && [ -n "$secret" ] || stop "Claritia gave no key. Run this again."
    made=1
  fi

  say "Sending an email to $account"
  answer=$(printf 'Authorization: Bearer %s\n' "$key" | curl -sS -m 30 -H @- -H 'Content-Type: application/json' -w '\n%{http_code}' \
    -d "{\"email\":\"account\",\"from_name\":\"Morning Telos\",\"to\":\"$account\",\"subject\":\"Morning Telos emails are on\",\"html\":\"<p>This is a test. Morning Telos can send through Claritia.</p>\",\"text\":\"This is a test. Morning Telos can send through Claritia.\"}" \
    "$api/api/v1/emails/send") || stop "Claritia at $api didn't answer. Run this again."
  case "$(tail -n 1 <<< "$answer")" in 2*) ;; *) stop "the test didn't go: $(head -n 1 <<< "$answer" | cut -c1-300)" ;; esac
  ! grep -q '"status":"suppressed"' <<< "$answer" || stop "Claritia has $account on its blocked list, so nothing was sent."
  # Only a key that works is saved: the app would send its sign-in emails with it.
  if [ -n "$made" ]; then
    save CLARITIA_WEBHOOK_SECRET "$secret"
    save CLARITIA_API_KEY "$key"
  fi
  say "Sent. If it isn't in your inbox within a few minutes, look in spam."
  echo "The key is saved. The app starts using it on its next deploy: GitHub, Actions, Build images, Run workflow."
}

# The records as a registrar asks for them, with how each one is doing.
records() {
  problem=$(one error)
  [ -z "$problem" ] || say "Claritia says: $problem"
  grep -q '^record' <<< "$now" || return 0
  servers=$(one nameservers)
  say "Add these DNS records for $(one zone)${servers:+ (its DNS is run by $servers)}. Keep the ones that are there already:"
  while IFS=$'\x1f' read -r _ state type name value priority seen; do
    case "$state" in verified) state=found ;; wrong) state="wrong, now: $seen" ;; *) state="not found yet" ;; esac
    printf '\n  %-9s %s\n  %-9s %s\n' Type "$type" Name "$name"
    [ -z "$priority" ] || printf '  %-9s %s\n' Priority "$priority"
    printf '  %-9s %s\n  %-9s %s\n' Value "$value" Status "$state"
  done < <(grep '^record' <<< "$now" | tr '\t' '\037')
  case "$servers" in *cloudflare*) printf '\nIn Cloudflare, set each CNAME to "DNS only" (grey cloud).\n' ;; esac
  printf '\nLooking for them every %s seconds. Leave this open, or press Ctrl+C and run this again later.\n' "${EVERY:-20}"
}

# The running container of an image.
container() {
  docker ps -q | xargs -r docker inspect -f '{{.Id}} {{.Config.Image}}' | awk -v image="$1" '$2 ~ "(^|/)" image "([:@]|$)" { print $1; exit }'
}
setting() { sed -n "s/^$1=//p" "$env" | tail -n 1; }
# Written over the same file, so its owner and permissions stay and the deploy can still read it.
save() {
  local rest
  rest=$(grep -v "^$1=" "$env" || true)
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" > "$env"
}
one() { sed -n "s/^$1\t//p" <<< "$told" | head -n 1; }
ask() {
  while :; do
    printf '%s%s: ' "$1" "${2:+ [$2]}" >&2
    read -r answer <&7 || stop "an answer is needed."
    answer=$(tr -d '[:space:]' <<< "${answer:-${2:-}}")
    # No quotes or backslashes: the address also goes in the test email.
    [[ "$answer" =~ ^[^@\'\"\\]+@[^@\'\"\\]+[.][^@\'\"\\]+$ ]] && { echo "$answer"; return; }
    echo "That isn't an email address." >&2
  done
}
say() { printf '\n%s\n' "$*"; }
stop() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
main "$@"
