import type { ExportDownload } from "@/lib/types"

const BASE = "/api"

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = "ApiError"
    this.status = status
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  )
}

function filenameFromDisposition(value: string | null): string | undefined {
  if (!value) return undefined
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(value)
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1])
    } catch {
      /* fall through to the quoted form */
    }
  }
  const quoted = /filename="([^"]*)"/i.exec(value)
  return quoted?.[1]
}

/** Fetch a streaming download endpoint and keep the server-provided filename. */
export async function download(path: string, init?: RequestInit): Promise<ExportDownload> {
  let res: Response
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    })
  } catch (err) {
    if (isAbortError(err)) throw err
    throw new ApiError(err instanceof Error ? err.message : "Network request failed", 0)
  }

  if (!res.ok) {
    if (res.status === 401) {
      try {
        window.dispatchEvent(new Event("mongoui-unauthorized"))
      } catch {
        /* ignore */
      }
    }
    let message = res.statusText || `Request failed with status ${res.status}`
    try {
      const body = (await res.json()) as { error?: unknown }
      if (body && typeof body.error === "string") message = body.error
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(message, res.status)
  }

  const blob = await res.blob()
  const countHeader = res.headers.get("X-Mongoui-Export-Count")
  const parsedCount = countHeader === null ? undefined : Number(countHeader)
  return {
    blob,
    filename: filenameFromDisposition(res.headers.get("Content-Disposition")) ?? "export",
    count:
      parsedCount !== undefined && Number.isFinite(parsedCount) && parsedCount >= 0
        ? parsedCount
        : undefined,
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    })
  } catch (err) {
    // A user-cancelled request must not be turned into a generic network error.
    if (isAbortError(err)) throw err
    throw new ApiError(err instanceof Error ? err.message : "Network request failed", 0)
  }

  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }

  if (!res.ok) {
    // A 401 means the session expired or was never established; let the auth
    // gate show the login screen again.
    if (res.status === 401) {
      try {
        window.dispatchEvent(new Event("mongoui-unauthorized"))
      } catch {
        /* ignore */
      }
    }
    const message =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: unknown }).error)
        : res.statusText || `Request failed with status ${res.status}`
    throw new ApiError(message, res.status)
  }

  if (body && typeof body === "object" && "data" in body) {
    return (body as { data: T }).data
  }
  return body as T
}

export function enc(value: string) {
  return encodeURIComponent(value)
}

export const post = (path: string, body?: unknown) =>
  request<unknown>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) })

