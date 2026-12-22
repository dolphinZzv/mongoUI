// Package auth adds account authentication in front of the HTTP API. Local
// accounts can sign in with a password and/or TOTP (RFC 6238); OIDC accounts
// are provisioned by single sign-on. Multiple accounts are supported, each with
// a role: admin (full access and user management), readwrite (read + write
// data) or readonly (read only). Personal access tokens (PATs) allow scoped API
// access, and secrets are stored encrypted at rest with the same master key as
// the connection store.
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"mongoui/internal/config"
	"mongoui/internal/oidc"
)

const (
	cookieName = "mongoui_session"
	sessionTTL = 30 * 24 * time.Hour
	issuerName = "MongoUI"

	// MinPasswordLength and MaxPasswordBytes bound local account passwords.
	// bcrypt only considers the first 72 bytes, so longer inputs are rejected
	// instead of being silently truncated.
	MinPasswordLength = 8
	MaxPasswordBytes  = 72

	tokenMarker = "moui_pat_"

	// ScopeRead grants read-only API access, ScopeWrite adds data mutations and
	// ScopeAdmin allows server-wide administration. Tokens never grant more
	// than the account's current role.
	ScopeRead  = "read"
	ScopeWrite = "write"
	ScopeAdmin = "admin"
)

// Role controls what an authenticated account may do.
type Role string

const (
	RoleAdmin     Role = "admin"
	RoleReadWrite Role = "readwrite"
	RoleReadOnly  Role = "readonly"
)

func validRole(role Role) bool {
	return role == RoleAdmin || role == RoleReadWrite || role == RoleReadOnly
}

func validatePassword(password string) error {
	if utf8.RuneCountInString(password) < MinPasswordLength {
		return errors.New("password must be at least 8 characters")
	}
	if len(password) > MaxPasswordBytes {
		return errors.New("password must be at most 72 bytes")
	}
	return nil
}

func hashPassword(password string) (string, error) {
	if err := validatePassword(password); err != nil {
		return "", err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", err
	}
	return string(hash), nil
}

func normalizeScopes(scopes []string) ([]string, error) {
	seen := map[string]bool{}
	for _, scope := range scopes {
		scope = strings.ToLower(strings.TrimSpace(scope))
		switch scope {
		case "":
			continue
		case ScopeRead, ScopeWrite, ScopeAdmin:
			seen[scope] = true
		default:
			return nil, errors.New("invalid scope: " + scope)
		}
	}
	if len(seen) == 0 {
		return nil, errors.New("at least one scope is required")
	}
	// Write and admin imply read; admin implies write. This keeps scope checks
	// simple and prevents a token that can mutate data but cannot read it.
	if seen[ScopeAdmin] {
		seen[ScopeWrite] = true
	}
	if seen[ScopeWrite] {
		seen[ScopeRead] = true
	}
	out := make([]string, 0, 3)
	for _, scope := range []string{ScopeRead, ScopeWrite, ScopeAdmin} {
		if seen[scope] {
			out = append(out, scope)
		}
	}
	return out, nil
}

func scopesAllowedForRole(role Role, scopes []string) bool {
	has := func(scope string) bool {
		for _, item := range scopes {
			if item == scope {
				return true
			}
		}
		return false
	}
	switch role {
	case RoleAdmin:
		return true
	case RoleReadWrite:
		return !has(ScopeAdmin)
	case RoleReadOnly:
		return !has(ScopeWrite) && !has(ScopeAdmin)
	default:
		return false
	}
}

// roleScopes returns the maximum scopes implied by a role.
func roleScopes(role Role) []string {
	switch role {
	case RoleAdmin:
		return []string{ScopeRead, ScopeWrite, ScopeAdmin}
	case RoleReadWrite:
		return []string{ScopeRead, ScopeWrite}
	case RoleReadOnly:
		return []string{ScopeRead}
	default:
		return nil
	}
}

// effectiveScopes intersects requested token scopes with what the account's
// current role allows, so a demoted account cannot keep elevated token rights.
func effectiveScopes(role Role, scopes []string) []string {
	allowed := map[string]bool{}
	for _, scope := range roleScopes(role) {
		allowed[scope] = true
	}
	out := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		if allowed[scope] {
			out = append(out, scope)
		}
	}
	return out
}

func hasScope(scopes []string, scope string) bool {
	for _, item := range scopes {
		if item == scope {
			return true
		}
	}
	return false
}

// userSource reports how an account was created. A local account is labelled
// "password" when it has no TOTP secret.
func userSource(user User) string {
	if strings.TrimSpace(user.Source) != "" {
		return user.Source
	}
	if user.Secret != "" {
		return "totp"
	}
	if user.PasswordHash != "" {
		return "password"
	}
	return "totp"
}

// ErrInvalidCode is returned when a submitted TOTP code does not match.
var ErrInvalidCode = errors.New("invalid code")

// ErrInvalidPassword is deliberately generic to avoid leaking which usernames
// exist.
var ErrInvalidPassword = errors.New("invalid username or password")

var dummyPasswordHash, _ = bcrypt.GenerateFromPassword([]byte("mongoui-invalid-password"), bcrypt.DefaultCost)

const (
	loginWindow          = 15 * time.Minute
	loginMaxFailures     = 8
	loginMaxUserFailures = 20
	loginLockout         = 5 * time.Minute
)

type loginAttempt struct {
	failures    []time.Time
	lockedUntil time.Time
}

// loginGuard throttles failed sign-ins per username + client IP. It is kept in
// memory: a process restart clears lockouts, which is acceptable for brute
// force protection without turning the auth file into a write-heavy log.
type loginGuard struct {
	mu        sync.Mutex
	attempts  map[string]*loginAttempt
	lastSweep time.Time
}

func newLoginGuard() *loginGuard {
	return &loginGuard{attempts: map[string]*loginAttempt{}}
}

func (g *loginGuard) allow(key string, now time.Time) (time.Duration, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.attempts == nil {
		g.attempts = map[string]*loginAttempt{}
	}
	if now.Sub(g.lastSweep) > 10*time.Minute {
		g.sweep(now)
	}
	attempt := g.attempts[key]
	if attempt == nil {
		return 0, true
	}
	if !attempt.lockedUntil.IsZero() {
		if now.Before(attempt.lockedUntil) {
			return attempt.lockedUntil.Sub(now), false
		}
		attempt.lockedUntil = time.Time{}
		attempt.failures = nil
	}
	cutoff := now.Add(-loginWindow)
	kept := attempt.failures[:0]
	for _, at := range attempt.failures {
		if at.After(cutoff) {
			kept = append(kept, at)
		}
	}
	attempt.failures = kept
	if len(attempt.failures) == 0 {
		delete(g.attempts, key)
	}
	return 0, true
}

func (g *loginGuard) fail(key string, now time.Time, maxFailures int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.attempts == nil {
		g.attempts = map[string]*loginAttempt{}
	}
	attempt := g.attempts[key]
	if attempt == nil {
		attempt = &loginAttempt{}
		g.attempts[key] = attempt
	}
	cutoff := now.Add(-loginWindow)
	kept := attempt.failures[:0]
	for _, at := range attempt.failures {
		if at.After(cutoff) {
			kept = append(kept, at)
		}
	}
	attempt.failures = append(kept, now)
	if len(attempt.failures) >= maxFailures {
		attempt.lockedUntil = now.Add(loginLockout)
		attempt.failures = nil
	}
}

func (g *loginGuard) succeed(key string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.attempts, key)
}

func (g *loginGuard) sweep(now time.Time) {
	cutoff := now.Add(-loginWindow)
	for key, attempt := range g.attempts {
		if !attempt.lockedUntil.IsZero() && now.Before(attempt.lockedUntil) {
			continue
		}
		last := time.Time{}
		for _, at := range attempt.failures {
			if at.After(last) {
				last = at
			}
		}
		if last.IsZero() || last.Before(cutoff) {
			delete(g.attempts, key)
		}
	}
	g.lastSweep = now
}

func loginKey(r *http.Request, username string) string {
	return strings.ToLower(strings.TrimSpace(username)) + "|" + clientIP(r)
}

func loginUserKey(username string) string {
	username = strings.ToLower(strings.TrimSpace(username))
	if username == "" {
		return ""
	}
	return "user|" + username
}

func clientIP(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

// Token is a personal access token. Only the SHA-256 hash is persisted; the raw
// token is returned exactly once when it is created.
type Token struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Prefix     string   `json:"prefix"`
	Hash       string   `json:"hash,omitempty"`
	Scopes     []string `json:"scopes"`
	CreatedAt  string   `json:"createdAt"`
	LastUsedAt string   `json:"lastUsedAt,omitempty"`
	ExpiresAt  string   `json:"expiresAt,omitempty"`
}

// User is one account. Source is "totp"/"password" (default local account) or
// "oidc" for accounts provisioned through single sign-on. Local accounts may
// have both a TOTP secret and a password.
type User struct {
	ID           string  `json:"id"`
	Username     string  `json:"username"`
	Secret       string  `json:"secret,omitempty"`
	PasswordHash string  `json:"passwordHash,omitempty"`
	Role         Role    `json:"role"`
	CreatedAt    string  `json:"createdAt"`
	Source       string  `json:"source,omitempty"`
	Email        string  `json:"email,omitempty"`
	Tokens       []Token `json:"tokens,omitempty"`
	// ConnectionIDs is the legacy allowlist. ConnectionRoles is the current
	// model: connection id -> readonly/readwrite. An empty map means all
	// connections inherit the account role.
	ConnectionIDs   []string        `json:"connectionIds,omitempty"`
	ConnectionRoles map[string]Role `json:"connectionRoles,omitempty"`
	// SessionVersion invalidates every existing browser session when it is
	// incremented (password change, admin reset, sign out everywhere).
	SessionVersion uint64 `json:"sessionVersion,omitempty"`
}

type storedConfig struct {
	Enabled bool   `json:"enabled"`
	Users   []User `json:"users,omitempty"`
	// Secret is the legacy single-account secret, migrated to Users on load.
	Secret string      `json:"secret,omitempty"`
	OIDC   *OIDCConfig `json:"oidc,omitempty"`
}

type pendingUser struct {
	username string
	role     Role
	secret   string
}

// Manager holds the accounts and the session signing key.
type Manager struct {
	mu         sync.Mutex
	path       string
	cipher     *config.Cipher
	sessionKey []byte
	enabled    bool
	users      []User
	pending    map[string]*pendingUser
	// oidc is the decrypted single sign-on configuration, if any.
	oidc *OIDCConfig

	oidcMu       sync.Mutex
	oidcProvider *oidc.Provider
	loginGuard   *loginGuard
}

// New loads (or prepares) the auth state under dataDir. masterKey derives the
// session signing key; cipher encrypts TOTP secrets at rest (both may be nil in
// tests).
func New(dataDir string, cipher *config.Cipher, masterKey []byte) (*Manager, error) {
	m := &Manager{
		path:       filepath.Join(dataDir, "auth.json"),
		cipher:     cipher,
		pending:    map[string]*pendingUser{},
		loginGuard: newLoginGuard(),
	}
	mac := hmac.New(sha256.New, masterKey)
	mac.Write([]byte("mongoui-session"))
	m.sessionKey = mac.Sum(nil)
	if err := m.load(); err != nil {
		return nil, err
	}
	return m, nil
}

func (m *Manager) decrypt(secret string) (string, error) {
	if m.cipher == nil || secret == "" {
		return secret, nil
	}
	return m.cipher.Decrypt(secret)
}

func (m *Manager) load() error {
	data, err := os.ReadFile(m.path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var sc storedConfig
	if err := json.Unmarshal(data, &sc); err != nil {
		return err
	}
	for i := range sc.Users {
		if sc.Users[i].Secret, err = m.decrypt(sc.Users[i].Secret); err != nil {
			return err
		}
		if sc.Users[i].PasswordHash, err = m.decrypt(sc.Users[i].PasswordHash); err != nil {
			return err
		}
		// Migrate the old allowlist to per-connection roles. An allowlisted
		// connection inherited the account role before this field existed.
		if len(sc.Users[i].ConnectionRoles) == 0 && len(sc.Users[i].ConnectionIDs) > 0 {
			roles := make(map[string]Role, len(sc.Users[i].ConnectionIDs))
			role := RoleReadWrite
			if sc.Users[i].Role == RoleReadOnly {
				role = RoleReadOnly
			}
			for _, id := range sc.Users[i].ConnectionIDs {
				if strings.TrimSpace(id) != "" {
					roles[id] = role
				}
			}
			sc.Users[i].ConnectionRoles = roles
		}
	}
	// Migrate the legacy single-account file to a users list.
	if len(sc.Users) == 0 && sc.Secret != "" {
		secret, err := m.decrypt(sc.Secret)
		if err != nil {
			return err
		}
		sc.Users = []User{{
			ID:        uuid.NewString(),
			Username:  "admin",
			Secret:    secret,
			Role:      RoleAdmin,
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
		}}
	}
	if sc.OIDC != nil {
		if sc.OIDC.ClientSecret, err = m.decrypt(sc.OIDC.ClientSecret); err != nil {
			return err
		}
	}
	m.users = sc.Users
	m.oidc = sc.OIDC
	m.enabled = sc.Enabled && len(sc.Users) > 0
	return nil
}

// save writes the state. The caller must hold m.mu.
func (m *Manager) save() error {
	users := make([]User, len(m.users))
	copy(users, m.users)
	for i := range users {
		if m.cipher != nil {
			enc, err := m.cipher.Encrypt(users[i].Secret)
			if err != nil {
				return err
			}
			users[i].Secret = enc
			enc, err = m.cipher.Encrypt(users[i].PasswordHash)
			if err != nil {
				return err
			}
			users[i].PasswordHash = enc
		}
	}
	oidcCfg, err := oidcToStore(m.oidc, m.cipher)
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(storedConfig{Enabled: m.enabled, Users: users, OIDC: oidcCfg}, "", "  ")
	if err != nil {
		return err
	}
	tmp := m.path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, m.path)
}
