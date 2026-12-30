import { readFileSync, rmSync } from "node:fs"

import type { E2EState } from "./state"

const API = "http://127.0.0.1:18299"
const WORKERS = Math.max(1, Number(process.env.MONGOUI_E2E_WORKERS || "2"))

export default async function globalTeardown() {
  for (let worker = 0; worker < WORKERS; worker++) {
    const path = new URL(`./.state-${worker}.json`, import.meta.url)
    let state: E2EState
    try {
      state = JSON.parse(readFileSync(path, "utf8")) as E2EState
    } catch {
      continue
    }
    await fetch(
      `${API}/api/connections/${state.connectionId}/databases/${encodeURIComponent(
        state.database,
      )}`,
      { method: "DELETE", headers: { Cookie: state.cookie } },
    ).catch(() => undefined)
    rmSync(path, { force: true })
  }
  rmSync(new URL("./.state.json", import.meta.url), { force: true })
  rmSync(new URL("./.auth.json", import.meta.url), { force: true })
}
