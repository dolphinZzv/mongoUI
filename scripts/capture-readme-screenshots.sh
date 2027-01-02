#!/usr/bin/env bash
#
# Regenerate the screenshots embedded in README.md from the real UI.
#
# - Uses an isolated temporary MongoDB when `mongod` is available locally; CI
#   can pass MONGOUI_DOCS_MONGO_URI / MONGOUI_E2E_MONGO_URI to reuse its service.
# - Loads local secrets from the gitignored .env file.
# - Requires a real LongCat API key for the AI assistant screenshot (never uses
#   a fake AI server).
# - Set MONGOUI_DOCS_SKIP_AI=1 for a fast pass that keeps the existing AI
#   screenshot while refreshing the other UI screenshots.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi

export MONGOUI_DOCS_SKIP_AI="${MONGOUI_DOCS_SKIP_AI:-0}"
if [[ "$MONGOUI_DOCS_SKIP_AI" != "1" ]]; then
  if [[ -z "${LONGCAT_API_KEY:-}" ]]; then
    echo "error: LONGCAT_API_KEY is missing. Add it to the gitignored .env file." >&2
    exit 1
  fi
  export LONGCAT_BASE_URL="${LONGCAT_BASE_URL:-https://api.longcat.chat/openai/v1}"
  export LONGCAT_MODEL="${LONGCAT_MODEL:-LongCat-2.6-Flash-Preview}"
fi

MONGOD_PID=""
MONGOD_DIR=""
cleanup() {
  if [[ -n "$MONGOD_PID" ]] && kill -0 "$MONGOD_PID" 2>/dev/null; then
    kill "$MONGOD_PID" 2>/dev/null || true
    wait "$MONGOD_PID" 2>/dev/null || true
  fi
  if [[ -n "$MONGOD_DIR" && -d "$MONGOD_DIR" ]]; then
    rm -rf "$MONGOD_DIR"
  fi
}
trap cleanup EXIT

MONGO_URI="${MONGOUI_DOCS_MONGO_URI:-${MONGOUI_E2E_MONGO_URI:-}}"
if [[ -z "$MONGO_URI" ]]; then
  if command -v mongod >/dev/null 2>&1; then
    MONGOD_DIR="$(mktemp -d /tmp/mongoui-docs-mongo.XXXXXX)"
    PORT="$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
    mongod --dbpath "$MONGOD_DIR" --port "$PORT" --bind_ip 127.0.0.1 \
      --logpath "$MONGOD_DIR/mongod.log" --quiet &
    MONGOD_PID=$!
    READY=0
    for _ in $(seq 1 80); do
      if node -e "const s=require('net').connect($PORT,'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0)});s.on('error',()=>process.exit(1))" 2>/dev/null; then
        READY=1
        break
      fi
      sleep 0.25
    done
    if [[ "$READY" -ne 1 ]]; then
      echo "error: temporary mongod did not start; see $MONGOD_DIR/mongod.log" >&2
      exit 1
    fi
    MONGO_URI="mongodb://127.0.0.1:$PORT"
  else
    MONGO_URI="mongodb://127.0.0.1:27017"
  fi
fi

export MONGOUI_E2E_MONGO_URI="$MONGO_URI"
export MONGOUI_DOCS_SCREENSHOTS=1
export MONGOUI_E2E_WORKERS=1
export MONGOUI_DOCS_DIR="${MONGOUI_DOCS_DIR:-$ROOT/docs}"

cd "$ROOT/frontend"
pnpm exec playwright test e2e/docs-screenshots.spec.ts --reporter=list
