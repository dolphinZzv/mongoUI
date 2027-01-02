# AGENTS.md

Guidance for coding agents and contributors working in this repository.

## Project overview

MongoUI is a self-hosted MongoDB management UI. The backend is a single Go
binary that embeds the built React front-end, exposes the HTTP API, MCP server,
AI agent and automation features, and stores configuration in a local data
directory. The front-end is a Vite + React + TypeScript SPA.

Key directories:

- `backend/` — Go module. HTTP handlers are thin adapters under
  `internal/api`, business logic lives in `internal/service`, MongoDB scripting
  lives in `internal/mongoscript`, and shared config/types live under
  `internal/config`.
- `frontend/src/lib/api/` — typed API clients grouped by domain (barrel at
  `lib/api.ts`). Add new endpoint wrappers here, not ad hoc `fetch` calls.
- `frontend/src/lib/types/` — domain types; `lib/types/index.ts` is the barrel.
- `frontend/src/lib/` — pure helpers and persistence; use `lib/storage.ts` for
  versioned localStorage access instead of calling `localStorage` directly.
- `frontend/src/components/` — feature components. The documents table lives in
  `components/documents/`; dialogs are lazy-mounted where possible.
- `frontend/src/hooks/` — reusable stateful frontend logic.
- `frontend/src/lib/i18n/locales/{zh,en}/` — every user-visible string must be
  added to both Chinese and English dictionaries.
- `frontend/e2e/` — Playwright E2E specs and worker-isolated fixtures.
- `docs/` — user documentation and README screenshots.

## Toolchain and local setup

Use the versions in `mise.toml` (Go 1.27.5, Node 26.12.1, pnpm 12.15.0).
Install front-end dependencies with `pnpm install --frozen-lockfile` in
`frontend/`. MongoDB is required for integration and E2E tests.

Common commands (run from the repository root unless noted):

```bash
bash scripts/check-fast.sh       # gofmt, go vet, Go tests, MongoDB integration, tsc, vitest
bash scripts/build.sh            # production front-end + embedded Go binary
make test-unit                   # Go unit (no Mongo) + frontend typecheck/unit
make test-e2e-smoke              # critical @smoke Playwright tests
make test-e2e                    # full Playwright E2E suite
make docs-screenshots            # regenerate README screenshots (real UI + LongCat)
make seed MONGO=...              # seed local demo data
```

For browser tests, `frontend/e2e/README.md` documents the isolated backend,
per-worker MongoDB databases and required environment variables. Local E2E may
take tens of seconds per test; prefer targeted `--grep` runs while iterating.

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if the Playwright browser is already
installed outside the default cache path.

## Mandatory commit audits (behavior + visual)

Every commit must pass both a **behavior audit** and a **visual audit** before it
is committed/pushed. Do not push code based only on compilation or DOM
assertions.

1. **Behavior audit**
   - Run the relevant automated checks: `bash scripts/check-fast.sh` for code
     changes, `bash scripts/build.sh` for front-end/embedded changes, targeted
     Go integration tests and Playwright E2E cases for the touched behavior.
   - Exercise the actual user flow in the production build (`vite preview` or
     the built binary), including error, empty and pagination states where
     relevant.
   - Record the commands and observed results in the commit message body or the
     handoff summary. Never claim a check passed without tool output.
2. **Visual audit**
   - For every UI-visible change, run Playwright against the production build,
     capture a screenshot of the affected state (normal, hover, open popover,
     scrolled, etc.), and inspect the actual image for layout, clipping,
     alignment, sticky/z-index behavior, theme and locale consistency.
   - Compare against the previous screenshot or baseline when changing existing
     screens, and verify that README/docs screenshots stay accurate.
   - Do not rely only on locator assertions or DOM text for visual correctness.
3. **Documentation-only / non-UI commits**
   - Still run a behavior audit (e.g. `git diff --check`, docs link/path checks)
     and explicitly record the visual audit as **N/A** with the reason (no
     user-visible surface changed). Never omit the audit record entirely.
4. **Audit record**
   - Include an `Audit:` section in the commit body or final handoff with:
     behavior checks + results, visual checks + screenshot path/observation (or
     N/A reason), and UI/binary size when the front-end/embedded binary changed.

## Verification expectations

- Run `bash scripts/check-fast.sh` after code changes. Run `bash scripts/build.sh`
  before pushing changes that affect the front-end or embed assets.
- Keep the embedded UI at or below **520,000 bytes** (`backend/web/dist`, checked
  in CI) and the compiled binary at or below **16,500,000 bytes**.
- Do not delete or weaken existing tests or regression coverage. Add unit tests
  for pure helpers and E2E tests for user-visible behavior.
- Run `git diff --check` before committing.

## Compatibility and architecture rules

- Preserve existing public HTTP API, MCP tool, Agent command and mongoscript
  contracts unless explicitly asked to change them.
- Avoid adding dependencies unless strictly necessary; prefer existing
  components, helpers and browser APIs.
- Backend handlers stay thin: validate/decode input, call a service, map service
  errors (`ValidationError`, `ConfigError`, `ProviderError`, `NotFoundError`,
  `ForbiddenError`, `TooLargeError`, `ConflictError`) to HTTP responses.
- Keep React state and DOM interactions responsive: memoize expensive derived
  work (Markdown rendering, table cells, chat rows) and avoid redundant network
  requests on render or per-message send.
- Persisted preferences must stay backward compatible. New fields need safe
  defaults when reading older localStorage payloads; never drop unknown data
  during normalization. Use `lib/storage.ts`; key changes must be explicit.
- `mongoscript` method metadata, dispatch, write detection, summaries and help
  output are driven by the registry in `internal/mongoscript/registry.go`; keep
  them as a single source of truth.
- Agent browser commands are registered with an explicit `scope` and `owner`
  (`global < page < panel < dialog`) so page/panel commands do not shadow each
  other; use `activateAgentCommandOwner` for hover/focus ownership.
- SSE agent chat must always terminate with the `done` event; the frontend
  treats a stream without `done` as an error.
- AI/MCP write actions must go through the existing approval/proposal flow where
  required; do not bypass read-only connection checks or server-side permission
  enforcement.
- Never expose API keys, tokens or secrets in responses, logs, UI or committed
  files. Sanitize untrusted HTML and restrict external links/images using the
  existing helpers.

## Release and git hygiene

- Release flow: update `backend/internal/api/changelog.go`, run
  `./scripts/sync-version.sh vX.Y.Z`, commit, tag `vX.Y.Z`, and push. CI/release
  workflows are triggered by tags.
- Never commit generated or local-only paths: `.pi/`, `bin/`, `data/`,
  `frontend/dist/`, `backend/web/dist/*`, `frontend/e2e/.state*.json`,
  `frontend/e2e/.auth.json`, test results, coverage output or secrets.
- Keep commits focused and leave a clean working tree (apart from ignored local
  tooling state such as `.pi/`).

## Local secrets and LongCat (for docs screenshots)

- Copy `.env.example` to `.env` and fill in `LONGCAT_API_KEY` locally. `.env`
  and `.env.*` are gitignored by `.gitignore` (only `.env.example` is tracked);
  never commit the real key.
- LongCat defaults used for README/docs screenshot generation:
  - `LONGCAT_BASE_URL=https://api.longcat.chat/openai/v1`
  - `LONGCAT_MODEL=LongCat-2.6-Flash-Preview`
  - `LONGCAT_API_KEY=<your key>`
- Use the real LongCat provider for docs/README AI screenshots rather than a fake
  AI server; `make docs-screenshots` loads the gitignored `.env`, starts an
  isolated temporary MongoDB when available, and writes `docs/*.png` from the
  production UI. The `README screenshots` GitHub Action runs the same script and
  commits refreshed docs images automatically (add `LONGCAT_API_KEY` as a
  repository secret and, on protected branches, `RELEASE_TOKEN` if needed).
  Do not echo, log or paste key values into commits, PR descriptions or issues.
- Other contributors can follow the same `.env` workflow for any provider
  credentials they need locally; keep `.env.example` updated with empty
  placeholders only.
