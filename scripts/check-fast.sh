#!/usr/bin/env bash
#
# Fast local feedback loop: formatting, Go vet/unit tests and frontend
# typecheck/unit tests. Integration tests stay skipped without MongoDB.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> gofmt check"
unformatted="$(gofmt -l backend)"
if [[ -n "$unformatted" ]]; then
  echo "gofmt required for:" >&2
  echo "$unformatted" >&2
  echo "Run: make fmt" >&2
  exit 1
fi

echo "==> Go vet + unit tests"
(
  cd backend
  MONGOUI_TEST_MONGO_URI= go vet ./...
  MONGOUI_TEST_MONGO_URI= go test ./...
)

if [[ ! -d frontend/node_modules ]]; then
  echo "==> Installing frontend dependencies"
  (cd frontend && pnpm install --frozen-lockfile)
fi

echo "==> Frontend typecheck + unit tests"
(
  cd frontend
  pnpm run typecheck
  pnpm run test
)

echo "==> Fast checks passed"
