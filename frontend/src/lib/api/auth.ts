import { request, enc } from "@/lib/api/client"
import type {
  AuthRole,
  AuthScope,
  AuthStatus,
  AuthSetup,
  AuthUser,
  AuthToken,
  AuthTokenCreate,
  OIDCConfig,
  AuthUserSetup,
} from "@/lib/types"

export const authApi = {
  authStatus: () => request<AuthStatus>("/auth/status", { cache: "no-store" }),
  authSetupBegin: () => request<AuthSetup>("/auth/setup/begin", { method: "POST" }),
  authSetupConfirm: (code: string) =>
    request<{ enabled: boolean }>("/auth/setup/confirm", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  authSetupPassword: (username: string, password: string) =>
    request<{ enabled: boolean; username: string; role: AuthRole }>("/auth/setup/password", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  authLogin: (username: string, code: string) =>
    request<{ authenticated: boolean; username?: string; role?: AuthRole }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, code }),
    }),
  authLoginPassword: (username: string, password: string) =>
    request<{ authenticated: boolean; username?: string; role?: AuthRole }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password, method: "password" }),
    }),
  authLock: () => request<{ locked: boolean }>("/auth/lock", { method: "POST" }),
  authUnlock: (input: { method: "password" | "totp"; password?: string; code?: string }) =>
    request<{ unlocked: boolean }>("/auth/unlock", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  authChangePassword: (currentPassword: string, newPassword: string) =>
    request<{ updated: boolean }>("/auth/password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  listAuthTokens: () => request<AuthToken[]>("/auth/tokens", { cache: "no-store" }),
  createAuthToken: (name: string, scopes: AuthScope[], expiresAt?: string) =>
    request<AuthTokenCreate>("/auth/tokens", {
      method: "POST",
      body: JSON.stringify({ name, scopes, expiresAt }),
    }),
  deleteAuthToken: (id: string) =>
    request<{ deleted: string }>(`/auth/tokens/${enc(id)}`, { method: "DELETE" }),
  authLogout: (all = false) =>
    request<{ authenticated: boolean }>("/auth/logout", {
      method: "POST",
      body: all ? JSON.stringify({ all: true }) : undefined,
    }),
  authOIDCConfig: () =>
    request<{ enabled: boolean; buttonLabel?: string }>("/auth/oidc/config"),
  getOIDCSettings: () => request<OIDCConfig>("/auth/oidc/settings"),
  updateOIDCSettings: (input: Partial<OIDCConfig>) =>
    request<OIDCConfig>("/auth/oidc/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  listAuthUsers: () => request<AuthUser[]>("/auth/users", { cache: "no-store" }),
  createAuthUser: (username: string, role: AuthRole) =>
    request<AuthUserSetup>("/auth/users", {
      method: "POST",
      body: JSON.stringify({ username, role }),
    }),
  createAuthUserPassword: (username: string, role: AuthRole, password: string) =>
    request<AuthUser>("/auth/users", {
      method: "POST",
      body: JSON.stringify({ username, role, password }),
    }),
  updateAuthUserPassword: (id: string, password: string) =>
    request<{ id: string; role?: AuthRole }>(`/auth/users/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ password }),
    }),
  confirmAuthUser: (id: string, code: string) =>
    request<AuthUser>(`/auth/users/${enc(id)}/confirm`, {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  updateAuthUserRole: (id: string, role: AuthRole) =>
    request<{ id: string; role: AuthRole }>(`/auth/users/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  updateAuthUserConnections: (id: string, connectionIds: string[]) =>
    request<{ id: string }>(`/auth/users/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ connectionIds }),
    }),
  updateAuthUserConnectionRoles: (
    id: string,
    connectionRoles: Record<string, "readonly" | "readwrite">,
  ) =>
    request<{ id: string }>(`/auth/users/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ connectionRoles }),
    }),
  deleteAuthUser: (id: string) =>
    request<{ deleted: string }>(`/auth/users/${enc(id)}`, { method: "DELETE" }),

}
