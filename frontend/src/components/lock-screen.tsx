import * as React from "react"
import { KeyRound, Loader2, LockKeyhole, LogIn, LogOut, ShieldCheck } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LanguageToggle } from "@/components/language-toggle"
import { Logo } from "@/components/logo"
import { api } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import type { AuthStatus } from "@/lib/types"

interface LockScreenProps {
  status: AuthStatus
  /** Re-fetch auth status after a successful unlock. */
  onUnlocked: () => void | Promise<void>
  /** Sign out and return to the login screen. */
  onSignOut: () => void | Promise<void>
}

type UnlockMethod = "password" | "totp"

/**
 * Full-screen lock overlay. The session stays server-side, but the locked token
 * is rejected by the data API until the current account re-verifies a password
 * or TOTP code.
 */
export function LockScreen({ status, onUnlocked, onSignOut }: LockScreenProps) {
  const { t } = useI18n()
  const canPassword = Boolean(status.hasPassword)
  const canTOTP = Boolean(status.hasTOTP)
  const ssoOnly = status.source === "oidc" && !canPassword && !canTOTP
  const [method, setMethod] = React.useState<UnlockMethod>(canPassword ? "password" : "totp")
  const [password, setPassword] = React.useState("")
  const [code, setCode] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [signingOut, setSigningOut] = React.useState(false)
  const [error, setError] = React.useState("")
  const passwordRef = React.useRef<HTMLInputElement>(null)
  const codeRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      if (method === "password") passwordRef.current?.focus()
      else codeRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [method])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError("")
    setBusy(true)
    try {
      await api.authUnlock(
        method === "password"
          ? { method, password }
          : { method, code: code.trim() },
      )
      await onUnlocked()
    } catch (err) {
      setError(err instanceof Error ? err.message : t("lock.unlockFailed"))
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    setSigningOut(true)
    try {
      await onSignOut()
    } finally {
      setSigningOut(false)
    }
  }

  const localMethods = canPassword || canTOTP

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-screen-title"
      className="bg-background/95 fixed inset-0 z-[100] flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ zIndex: 2147483647 }}
    >
      <Card className="w-full max-w-md shadow-xl">
        <CardHeader>
          <div className="mb-1 flex items-center justify-between">
            <Logo className="size-8" />
            <LanguageToggle />
          </div>
          <CardTitle id="lock-screen-title" className="flex items-center gap-2">
            <LockKeyhole className="size-5" /> {t("lock.title")}
          </CardTitle>
          <CardDescription>
            {t("lock.desc", { name: status.username ?? "" })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="bg-muted/40 rounded-md border px-3 py-2">
            <p className="truncate text-sm font-medium">{status.username}</p>
            <p className="text-muted-foreground text-xs">{t("lock.locked")}</p>
          </div>

          {ssoOnly ? (
            <div className="space-y-3">
              <p className="text-muted-foreground text-xs">{t("lock.oidcOnly")}</p>
              <Button
                type="button"
                className="w-full"
                onClick={() => {
                  window.location.href = "/api/auth/oidc/login"
                }}
              >
                <LogIn />{" "}
                {t("lock.sso", { label: status.oidc?.buttonLabel || t("auth.sso") })}
              </Button>
            </div>
          ) : localMethods ? (
            <form onSubmit={submit} className="space-y-4">
              {canPassword && canTOTP ? (
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={method === "password" ? "secondary" : "outline"}
                    onClick={() => {
                      setMethod("password")
                      setError("")
                    }}
                  >
                    <KeyRound /> {t("auth.method.password")}
                  </Button>
                  <Button
                    type="button"
                    variant={method === "totp" ? "secondary" : "outline"}
                    onClick={() => {
                      setMethod("totp")
                      setError("")
                    }}
                  >
                    <ShieldCheck /> {t("auth.method.totp")}
                  </Button>
                </div>
              ) : null}

              {method === "password" && canPassword ? (
                <div className="space-y-1">
                  <Label htmlFor="lock-password">{t("auth.passwordLabel")}</Label>
                  <Input
                    ref={passwordRef}
                    id="lock-password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    autoFocus
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <Label htmlFor="lock-code">{t("auth.codeLabel")}</Label>
                  <Input
                    ref={codeRef}
                    id="lock-code"
                    value={code}
                    maxLength={6}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className="font-mono tracking-[0.3em]"
                    autoFocus
                  />
                </div>
              )}

              {error ? <p className="text-destructive text-xs">{error}</p> : null}

              <Button
                type="submit"
                className="w-full"
                disabled={
                  busy ||
                  (method === "password" ? password.length === 0 : code.length !== 6)
                }
              >
                {busy ? <Loader2 className="animate-spin" /> : <LockKeyhole />}
                {t("lock.unlock")}
              </Button>
            </form>
          ) : (
            <p className="text-muted-foreground text-xs">{t("lock.noMethods")}</p>
          )}

          <div className="flex items-center justify-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || signingOut}
              onClick={() => void signOut()}
            >
              {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
              {t("lock.signOut")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
