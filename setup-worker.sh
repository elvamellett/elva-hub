#!/bin/bash
# Elva Hub: adds the Supabase key to the elva-claude Worker and deploys the new worker.js.
# Run:  bash <(curl -fsSL https://raw.githubusercontent.com/elvamellett/elva-hub/smarter-claude/setup-worker.sh)
# Keys are typed into Cloudflare's own tool. This script never sees, saves or prints them.
set -euo pipefail
NAME=elva-claude
URL=https://elva-claude.elvamellett05.workers.dev
SRC=${HUB_SRC:-https://raw.githubusercontent.com/elvamellett/elva-hub/smarter-claude/worker.js}
stop(){ echo; echo "STOPPED: $1"; echo "Copy what you see here to Claude (no keys)."; exit 1; }
command -v npx >/dev/null || stop "Node is not installed on this computer."
DIR=$(mktemp -d); trap 'rm -rf "$DIR"' EXIT; cd "$DIR"
curl -fsSL "$SRC" -o worker.js || stop "Could not download worker.js."
grep -q "'x-hub-worker': '3'" worker.js || stop "That is not the new worker.js."
cat > wrangler.toml <<T
name = "$NAME"
main = "worker.js"
compatibility_date = "2026-06-01"
workers_dev = true
keep_vars = true
[triggers]
crons = ["*/15 * * * *"]
T
W="npx --yes wrangler@4"
if [ "${1:-}" = "--check" ]; then $W deploy --dry-run; exit 0; fi
echo "1 of 4  Signing in to Cloudflare. If your browser opens, click Allow."
WHO=$($W whoami 2>/dev/null || true); [[ "$WHO" == *"Account ID"* ]] || $W login || stop "Cloudflare sign-in did not finish."
echo "2 of 4  Checking that $NAME is in this account."
SECRETS=$($W secret list --name "$NAME" 2>&1) || { echo "$SECRETS"; stop "Could not find $NAME in this Cloudflare account."; }
for s in HUB_TOKEN ANTHROPIC_KEY; do echo "$SECRETS" | grep -q "$s" || stop "$NAME has no $s, so this may be the wrong Worker. Nothing was changed."; done
if echo "$SECRETS" | grep -q SUPABASE_SECRET; then echo "3 of 4  The Supabase key is already there."
else
  echo "3 of 4  Paste your Supabase secret key (starts with sb_secret_) and press Enter. It will not show your key."
  $W secret put SUPABASE_SECRET --name "$NAME" || stop "The key was not saved."
fi
echo "4 of 4  Deploying the new Worker."
$W deploy || stop "The deploy did not finish. Your old Worker is still running."
for i in 1 2 3 4 5 6; do
  sleep 5
  H=$(curl -s -o /dev/null -D - -X POST "$URL/state/get" -H 'Content-Type: application/json' -d '{}' | tr -d '\r' || true)
  if grep -qi '^x-hub-worker: 3$' <<<"$H"; then
    echo; echo "DONE. Steps 1 and 2 are finished. Tell Claude: worker done"; exit 0; fi
done
stop "It deployed, but the new version is not answering yet."
