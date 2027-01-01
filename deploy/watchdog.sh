#!/bin/sh
# Emails the team when something is wrong on the server, once, and again when it's fixed:
#   the app      chat.morningtelos.com doesn't answer at its public address 3 times in a row
#   the worker   the app says its job worker hasn't run for 10 minutes (GET /api/health)
#   the website  its container doesn't answer 3 times in a row
#   the disk     more than 85% full. It counts as fixed at 80%, so it can't flip back and forth
# Runs in the "watchdog" container (see docker-compose.yml). It can't tell when the whole server is down.
apk add --no-cache curl >/dev/null
APP_URL=${APP_URL:-https://chat.morningtelos.com}
send() {
  [ -z "$RESEND_API_KEY" ] && return
  printf '{"from":"Morning Telos <meet@morningtelos.com>","to":["%s"],"subject":"[Morning Telos alert] %s","text":"%s. Checked from the server every minute."}' "$ALERT_EMAIL" "$1" "$1" |
    curl -fs -m 15 https://api.resend.com/emails -H "Authorization: Bearer $RESEND_API_KEY" -H "Content-Type: application/json" --data-binary @- >/dev/null
}
# bad <name> <times in a row before it counts> <message>, and good <name> <message>. One email each way. An email that
# didn't go out is tried again on the next look.
bad() {
  eval "n=\$((\${$1_n:-0}+1)); told=\${$1_told:-0}; $1_n=\$n"
  if [ "$n" -ge "$2" ] && [ "$told" = 0 ] && send "$3"; then eval "$1_told=1"; fi
}
good() {
  eval "told=\${$1_told:-0}; $1_n=0"
  if [ "$told" = 1 ] && send "$2"; then eval "$1_told=0"; fi
}
sleep 240
while true; do
  if curl -fs -m 10 -o /dev/null "$APP_URL/api/version"; then
    good app "The app is back up"
    case "$(curl -fs -m 10 "$APP_URL/api/health")" in
      *'"worker":"stopped"'*) bad worker 1 "The job worker stopped, so scheduled work and messages are waiting" ;;
      *'"worker":"ok"'*) good worker "The job worker is running again" ;;
    esac
  else
    bad app 3 "chat.morningtelos.com is down"
  fi
  if curl -fs -m 10 -o /dev/null http://web/; then good site "The website is back up"; else bad site 3 "morningtelos.com is down"; fi
  # The container's own files are on the server's disk, so this is how full that is.
  used=$(df -P / | awk 'NR == 2 { print $5 + 0 }')
  if [ "${used:-0}" -gt 85 ]; then
    bad disk 1 "The server's disk is $used% full"
  elif [ "${used:-0}" -le 80 ]; then
    good disk "The server's disk has room again"
  fi
  sleep 60
done
