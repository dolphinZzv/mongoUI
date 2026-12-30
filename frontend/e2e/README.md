# Browser E2E tests

Playwright starts a throwaway backend (`frontend/../backend`, data in
`/tmp/mongoui-e2e-playwright`) and serves the production front-end via
`vite preview` on port 5285 (built once per run; much faster and closer to
production than the dev server). A fresh backend data directory is created for
every run, then the global setup creates the admin account, a MongoDB
connection and isolated seeded databases per worker. Playwright runs files in
parallel across workers (default 2, override with `MONGOUI_E2E_WORKERS`); tests
inside one file stay sequential.

Prerequisites:

- Go 1.27+
- MongoDB listening on `127.0.0.1:27017` (override with `MONGOUI_E2E_MONGO_URI`)
- `pnpm install --frozen-lockfile`
- `pnpm exec playwright install chromium`

Run:

```bash
cd frontend
pnpm test:e2e
```

The same suite runs in CI with a MongoDB service container. Pull requests run
the `@smoke` subset automatically (`pnpm test:e2e:smoke`); add the `run-e2e`
(or `full-ci`) label to run the full suite on a PR. Full E2E also runs on pushes
to `main`, release tags, nightly schedule and manual workflow dispatch.

Locally the Mongo instance may contain many unrelated databases; the test
navigates directly to the seeded collection, but a very busy shared server can
still make the collection view slow.
