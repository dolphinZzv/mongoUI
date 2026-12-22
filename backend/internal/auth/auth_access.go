package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

// --- authorization helpers --------------------------------------------------

type requestAccess struct {
	user     User
	scopes   []string
	viaToken bool
	tokenID  string
}

func (m *Manager) accessForToken(raw string) (requestAccess, bool) {
	sum := sha256.Sum256([]byte(raw))
	hash := hex.EncodeToString(sum[:])
	now := time.Now().UTC()
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		for j := range m.users[i].Tokens {
			token := &m.users[i].Tokens[j]
			if subtle.ConstantTimeCompare([]byte(token.Hash), []byte(hash)) != 1 {
				continue
			}
			if token.ExpiresAt != "" {
				expiry, err := time.Parse(time.RFC3339, token.ExpiresAt)
				if err != nil || !expiry.After(now) {
					return requestAccess{}, false
				}
			}
			// Persist last use at most every five minutes to avoid writing the
			// auth store on every API request.
			last, err := time.Parse(time.RFC3339, token.LastUsedAt)
			if token.LastUsedAt == "" || err != nil || now.Sub(last) >= 5*time.Minute {
				token.LastUsedAt = now.Format(time.RFC3339)
				_ = m.save()
			}
			user := m.users[i]
			return requestAccess{
				user:     user,
				scopes:   effectiveScopes(user.Role, token.Scopes),
				viaToken: true,
				tokenID:  token.ID,
			}, true
		}
	}
	return requestAccess{}, false
}

func (m *Manager) requestAccess(r *http.Request) (requestAccess, bool) {
	if !m.Enabled() {
		return requestAccess{
			user:   User{Username: "anonymous", Role: RoleAdmin},
			scopes: roleScopes(RoleAdmin),
		}, true
	}
	if id, ok := m.sessionUserID(r); ok {
		m.mu.Lock()
		user, found := m.userByID(id)
		m.mu.Unlock()
		if found {
			return requestAccess{user: user, scopes: roleScopes(user.Role)}, true
		}
	}
	if raw := bearerToken(r); raw != "" {
		return m.accessForToken(raw)
	}
	return requestAccess{}, false
}

// sessionUserState returns the session account and whether the session is
// locked. A locked session is still authenticated enough to unlock or log out,
// but every other authenticated helper treats it as absent.
func (m *Manager) sessionUserState(r *http.Request) (User, bool, bool) {
	if !m.Enabled() {
		return User{}, false, false
	}
	record, ok := m.sessionInfo(r)
	if !ok {
		return User{}, false, false
	}
	m.mu.Lock()
	user, found := m.userByID(record.userID)
	m.mu.Unlock()
	if !found {
		return User{}, false, false
	}
	return user, record.locked, true
}

// sessionUser returns the account authenticated by the session cookie only.
// Personal access tokens cannot be used to mint or revoke other tokens. Locked
// sessions are rejected, so password/token management cannot bypass the lock
// screen.
func (m *Manager) sessionUser(r *http.Request) (User, bool) {
	user, locked, ok := m.sessionUserState(r)
	if !ok || locked {
		return User{}, false
	}
	return user, true
}

// Role returns the caller's role. When auth is disabled every caller is an
// admin; when it is enabled an unauthenticated caller reports ok=false.
func (m *Manager) Role(r *http.Request) (Role, bool) {
	access, ok := m.requestAccess(r)
	if !ok {
		return "", false
	}
	return access.user.Role, true
}

// TokenScopes returns the scopes of a personal access token presented as a
// bearer token. Unlike Scopes it never accepts the browser session cookie, so
// API-style transports such as MCP can require a real PAT.
func (m *Manager) TokenScopes(r *http.Request) ([]string, bool) {
	raw := bearerToken(r)
	if raw == "" {
		return nil, false
	}
	access, ok := m.accessForToken(raw)
	if !ok {
		return nil, false
	}
	return access.scopes, true
}

// TokenConnectionIDs returns the connection allowlist for a PAT. A nil list
// means unrestricted (admin or an empty allowlist).
func (m *Manager) TokenConnectionIDs(r *http.Request) ([]string, bool) {
	raw := bearerToken(r)
	if raw == "" {
		return nil, false
	}
	access, ok := m.accessForToken(raw)
	if !ok {
		return nil, false
	}
	if access.user.Role == RoleAdmin || (len(access.user.ConnectionRoles) == 0 && len(access.user.ConnectionIDs) == 0) {
		return nil, true
	}
	ids := make([]string, 0, len(access.user.ConnectionRoles)+len(access.user.ConnectionIDs))
	if len(access.user.ConnectionRoles) > 0 {
		for id := range access.user.ConnectionRoles {
			ids = append(ids, id)
		}
	} else {
		ids = append(ids, access.user.ConnectionIDs...)
	}
	sort.Strings(ids)
	return ids, true
}

// TokenWritableConnectionIDs returns the connection ids the PAT may mutate. A
// nil slice means unrestricted; an empty non-nil slice means no writable
// connections.
func (m *Manager) TokenWritableConnectionIDs(r *http.Request) ([]string, bool) {
	raw := bearerToken(r)
	if raw == "" {
		return nil, false
	}
	access, ok := m.accessForToken(raw)
	if !ok {
		return nil, false
	}
	if access.user.Role == RoleAdmin || (len(access.user.ConnectionRoles) == 0 && len(access.user.ConnectionIDs) == 0) {
		return nil, true
	}
	ids := make([]string, 0)
	if len(access.user.ConnectionRoles) > 0 {
		for id, role := range access.user.ConnectionRoles {
			if role != RoleReadOnly {
				ids = append(ids, id)
			}
		}
	} else if access.user.Role != RoleReadOnly {
		ids = append(ids, access.user.ConnectionIDs...)
	}
	sort.Strings(ids)
	return ids, true
}

// UpdateUserConnections replaces an account's allowlist. An empty slice means
// all connections; ids are trimmed and de-duplicated.
func (m *Manager) UpdateUserConnections(id string, ids []string) error {
	m.mu.Lock()
	role := RoleReadWrite
	for i := range m.users {
		if m.users[i].ID == id {
			role = defaultConnectionRole(m.users[i])
			break
		}
	}
	m.mu.Unlock()
	roles := make(map[string]Role, len(ids))
	for _, value := range ids {
		value = strings.TrimSpace(value)
		if value != "" {
			roles[value] = role
		}
	}
	return m.UpdateUserConnectionRoles(id, roles)
}

// UpdateUserConnectionRoles replaces the per-connection roles. An empty map
// means all connections inherit the account role.
func (m *Manager) UpdateUserConnectionRoles(id string, roles map[string]Role) error {
	clean := make(map[string]Role, len(roles))
	for connectionID, role := range roles {
		connectionID = strings.TrimSpace(connectionID)
		if connectionID == "" {
			continue
		}
		if role != RoleReadOnly && role != RoleReadWrite {
			return errors.New("connection role must be readonly or readwrite")
		}
		clean[connectionID] = role
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != id {
			continue
		}
		old := m.users[i].ConnectionRoles
		oldIDs := m.users[i].ConnectionIDs
		m.users[i].ConnectionRoles = clean
		m.users[i].ConnectionIDs = nil
		if err := m.save(); err != nil {
			m.users[i].ConnectionRoles = old
			m.users[i].ConnectionIDs = oldIDs
			return err
		}
		return nil
	}
	return errors.New("account not found")
}

// AuditActor returns the account and PAT (when applicable) behind a request.
// It is used by the HTTP audit log; it never reveals credentials.
func (m *Manager) AuditActor(r *http.Request) (username, tokenID string) {
	// Locked sessions deliberately fail requestAccess, but their lock/unlock
	// attempts should still be attributed to the account in the audit log.
	if user, _, ok := m.sessionUserState(r); ok {
		return user.Username, ""
	}
	access, ok := m.requestAccess(r)
	if !ok {
		return "", ""
	}
	return access.user.Username, access.tokenID
}

// Scopes returns the effective scopes granted to this request. Session access
// receives every scope allowed by the account role.
func (m *Manager) Scopes(r *http.Request) ([]string, bool) {
	access, ok := m.requestAccess(r)
	if !ok {
		return nil, false
	}
	return access.scopes, true
}

// CanWrite reports whether the caller may modify data.
func (m *Manager) CanWrite(r *http.Request) bool {
	access, ok := m.requestAccess(r)
	return ok && access.user.Role != RoleReadOnly && hasScope(access.scopes, ScopeWrite)
}

func defaultConnectionRole(user User) Role {
	if user.Role == RoleReadOnly {
		return RoleReadOnly
	}
	return RoleReadWrite
}

// connectionRole returns the effective role for a connection, or "" when the
// account cannot access it.
func connectionRole(user User, connectionID string) Role {
	if user.Role == RoleAdmin {
		return RoleAdmin
	}
	if len(user.ConnectionRoles) > 0 {
		role, ok := user.ConnectionRoles[connectionID]
		if !ok || !validRole(role) {
			return ""
		}
		return role
	}
	if len(user.ConnectionIDs) > 0 {
		for _, id := range user.ConnectionIDs {
			if id == connectionID {
				return defaultConnectionRole(user)
			}
		}
		return ""
	}
	return user.Role
}

func connectionAllowed(user User, connectionID string) bool {
	return connectionRole(user, connectionID) != ""
}

func connectionWritable(user User, connectionID string) bool {
	role := connectionRole(user, connectionID)
	return role != "" && role != RoleReadOnly
}

// CanAccessConnection reports whether the caller may read the given connection.
func (m *Manager) CanAccessConnection(r *http.Request, connectionID string) bool {
	access, ok := m.requestAccess(r)
	return ok && connectionAllowed(access.user, connectionID)
}

// CanWriteConnection combines the account/role write check with the
// per-connection role. Admin accounts and empty maps are unrestricted.
func (m *Manager) CanWriteConnection(r *http.Request, connectionID string) bool {
	access, ok := m.requestAccess(r)
	return ok && access.user.Role != RoleReadOnly &&
		hasScope(access.scopes, ScopeWrite) && connectionWritable(access.user, connectionID)
}

// IsAdmin reports whether the caller may manage accounts and server settings.
func (m *Manager) IsAdmin(r *http.Request) bool {
	access, ok := m.requestAccess(r)
	return ok && access.user.Role == RoleAdmin && hasScope(access.scopes, ScopeAdmin)
}

// Current returns the authenticated account, if any.
func (m *Manager) Current(r *http.Request) (User, bool) {
	access, ok := m.requestAccess(r)
	return access.user, ok
}

// Middleware rejects unauthenticated API requests once auth is enabled.
func (m *Manager) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !m.Enabled() {
			next.ServeHTTP(w, r)
			return
		}
		if _, ok := m.requestAccess(r); ok {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"authentication required"}`))
	})
}

// --- HTTP endpoints ---------------------------------------------------------

// Routes returns the /api/auth endpoints.
func (m *Manager) Routes() chi.Router {
	r := chi.NewRouter()
	r.Get("/status", m.handleStatus)
	r.Post("/setup/begin", m.handleSetupBegin)
	r.Post("/setup/confirm", m.handleSetupConfirm)
	r.Post("/setup/password", m.handleSetupPassword)
	r.Post("/login", m.handleLogin)
	r.Post("/logout", m.handleLogout)
	r.Post("/lock", m.handleLock)
	r.Post("/unlock", m.handleUnlock)
	r.Post("/password", m.handleChangePassword)
	r.Get("/tokens", m.handleListTokens)
	r.Post("/tokens", m.handleCreateToken)
	r.Delete("/tokens/{id}", m.handleDeleteToken)

	r.Route("/oidc", func(r chi.Router) {
		r.Get("/config", m.handleOIDCConfig)
		r.Get("/login", m.handleOIDCLogin)
		r.Get("/callback", m.handleOIDCCallback)
		r.Get("/settings", m.handleOIDCSettings)
		r.Put("/settings", m.handleUpdateOIDCSettings)
	})

	r.Get("/users", m.handleListUsers)
	r.Post("/users", m.handleCreateUser)
	r.Post("/users/{id}/confirm", m.handleConfirmUser)
	r.Patch("/users/{id}", m.handleUpdateUser)
	r.Delete("/users/{id}", m.handleDeleteUser)
	return r
}
