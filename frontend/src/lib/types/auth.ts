export type AuthRole = "admin" | "readwrite" | "readonly"

export type AuthScope = "read" | "write" | "admin"

export interface AuthStatus {
  enabled: boolean
  authenticated: boolean
  needsSetup: boolean
  username?: string
  role?: AuthRole
  source?: string
  scopes?: AuthScope[]
  hasPassword?: boolean
  hasTOTP?: boolean
  /** True when the session exists but the screen is locked. */
  locked?: boolean
  passwordEnabled?: boolean
  totpEnabled?: boolean
  oidc?: { enabled: boolean; buttonLabel?: string }
}

export interface AuthSetup {
  secret: string
  otpauthUrl: string
  qr: string
}

export interface AuthUser {
  id: string
  username: string
  role: AuthRole
  createdAt: string
  source?: "password" | "totp" | "oidc"
  hasPassword?: boolean
  hasTOTP?: boolean
  email?: string
  connectionIds?: string[]
  connectionRoles?: Record<string, "readonly" | "readwrite">
}

export interface AuthToken {
  id: string
  name: string
  prefix: string
  scopes: AuthScope[]
  createdAt: string
  lastUsedAt?: string
  expiresAt?: string
}

export interface AuthTokenCreate {
  token: string
  info: AuthToken
}

export interface OIDCConfig {
  enabled: boolean
  issuer: string
  clientId: string
  clientSecret?: string
  redirectUrl?: string
  scopes?: string[]
  buttonLabel?: string
  tokenAuthMethod?: "client_secret_basic" | "client_secret_post"
  usernameClaim?: string
  groupsClaim?: string
  defaultRole: AuthRole
  adminGroups?: string[]
  readWriteGroups?: string[]
  readOnlyGroups?: string[]
  requireGroupMatch?: boolean
  allowedDomains?: string[]
  allowedEmails?: string[]
  requireVerifiedEmail?: boolean
  autoCreateUsers?: boolean
  syncRole?: boolean
  hasClientSecret?: boolean
}

export interface AuthUserSetup {
  id: string
  secret: string
  otpauthUrl: string
  qr: string
}
