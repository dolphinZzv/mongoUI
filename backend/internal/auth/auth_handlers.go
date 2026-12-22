package auth

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

type codeRequest struct {
	Code string `json:"code"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	// Account data is security-sensitive and must never be served from a browser
	// or reverse-proxy cache; otherwise a newly added account can stay invisible.
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Pragma", "no-cache")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]any{"error": err.Error()})
}

func ok(w http.ResponseWriter, data any) {
	writeJSON(w, http.StatusOK, map[string]any{"data": data})
}

func (m *Manager) requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	if m.IsAdmin(r) {
		return true
	}
	fail(w, http.StatusForbidden, errors.New("admin access required"))
	return false
}

func (m *Manager) handleStatus(w http.ResponseWriter, r *http.Request) {
	passwordEnabled, totpEnabled := m.Methods()
	data := map[string]any{
		"enabled":         m.Enabled(),
		"authenticated":   false,
		"locked":          false,
		"needsSetup":      !m.Enabled(),
		"passwordEnabled": passwordEnabled,
		"totpEnabled":     totpEnabled,
	}
	if cfg := m.OIDC(); cfg != nil && cfg.Enabled {
		label := strings.TrimSpace(cfg.ButtonLabel)
		if label == "" {
			label = "SSO"
		}
		data["oidc"] = map[string]any{"enabled": true, "buttonLabel": label}
	}
	if m.Enabled() {
		if user, locked, ok := m.sessionUserState(r); ok {
			data["authenticated"] = true
			data["locked"] = locked
			data["username"] = user.Username
			data["role"] = user.Role
			data["source"] = userSource(user)
			data["hasPassword"] = user.PasswordHash != ""
			data["hasTOTP"] = user.Secret != ""
			if !locked {
				if scopes, ok := m.Scopes(r); ok {
					data["scopes"] = scopes
				}
			}
		}
	}
	ok(w, data)
}

func (m *Manager) handleSetupBegin(w http.ResponseWriter, _ *http.Request) {
	secret, uri, qr, err := m.BeginSetup()
	if err != nil {
		fail(w, http.StatusConflict, err)
		return
	}
	ok(w, map[string]any{"secret": secret, "otpauthUrl": uri, "qr": qr})
}

func (m *Manager) handleSetupConfirm(w http.ResponseWriter, r *http.Request) {
	var req codeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	id, err := m.ConfirmSetup(req.Code)
	if err != nil {
		if errors.Is(err, ErrInvalidCode) {
			fail(w, http.StatusUnauthorized, err)
			return
		}
		fail(w, http.StatusBadRequest, err)
		return
	}
	setSessionCookie(w, r, m.newSession(id))
	ok(w, map[string]any{"enabled": true, "username": "admin", "role": RoleAdmin})
}

func (m *Manager) handleSetupPassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	if m.Enabled() {
		fail(w, http.StatusConflict, errors.New("authentication is already configured"))
		return
	}
	user, err := m.SetupWithPassword(req.Username, req.Password)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	setSessionCookie(w, r, m.newSession(user.ID))
	ok(w, map[string]any{"enabled": true, "username": user.Username, "role": user.Role})
}

func (m *Manager) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Code     string `json:"code"`
		Password string `json:"password"`
		Method   string `json:"method"`
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4096))
	if err := dec.Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	now := time.Now()
	ipKey := loginKey(r, req.Username)
	keys := []string{ipKey}
	if userKey := loginUserKey(req.Username); userKey != "" {
		keys = append(keys, userKey)
	}
	var retryAfter time.Duration
	for _, key := range keys {
		if retry, ok := m.loginGuard.allow(key, now); !ok && retry > retryAfter {
			retryAfter = retry
		}
	}
	if retryAfter > 0 {
		seconds := int(retryAfter.Seconds()) + 1
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		fail(w, http.StatusTooManyRequests, errors.New("too many failed login attempts; try again later"))
		return
	}
	var user User
	var err error
	if req.Method == "password" || req.Password != "" {
		user, err = m.LoginPassword(req.Username, req.Password)
	} else {
		user, err = m.Login(req.Username, req.Code)
	}
	if err != nil {
		for _, key := range keys {
			maxFailures := loginMaxFailures
			if strings.HasPrefix(key, "user|") {
				maxFailures = loginMaxUserFailures
			}
			m.loginGuard.fail(key, now, maxFailures)
		}
		fail(w, http.StatusUnauthorized, err)
		return
	}
	for _, key := range keys {
		m.loginGuard.succeed(key)
	}
	setSessionCookie(w, r, m.newSession(user.ID))
	ok(w, map[string]any{
		"authenticated": true,
		"username":      user.Username,
		"role":          user.Role,
	})
}

// handleLock replaces the browser session with a locked token. The token still
// identifies the account so /status can show the lock screen, but the data API
// rejects it until handleUnlock verifies the account's password or TOTP code.
func (m *Manager) handleLock(w http.ResponseWriter, r *http.Request) {
	user, locked, found := m.sessionUserState(r)
	if !found {
		fail(w, http.StatusUnauthorized, errors.New("a browser session is required"))
		return
	}
	if locked {
		ok(w, map[string]any{"locked": true})
		return
	}
	record, found := m.sessionInfo(r)
	if !found {
		fail(w, http.StatusUnauthorized, errors.New("a browser session is required"))
		return
	}
	setSessionCookie(w, r, m.newSessionUntil(user.ID, record.expiry, true))
	ok(w, map[string]any{"locked": true})
}

// handleUnlock verifies the current account's credentials and replaces the
// locked token with a normal session token. It never changes the session user.
func (m *Manager) handleUnlock(w http.ResponseWriter, r *http.Request) {
	user, _, found := m.sessionUserState(r)
	if !found {
		fail(w, http.StatusUnauthorized, errors.New("a browser session is required"))
		return
	}

	var req struct {
		Method   string `json:"method"`
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	method := strings.TrimSpace(req.Method)
	if method == "" {
		if strings.TrimSpace(req.Code) != "" {
			method = "totp"
		} else {
			method = "password"
		}
	}
	if method != "password" && method != "totp" {
		fail(w, http.StatusBadRequest, errors.New("method must be password or totp"))
		return
	}
	if user.Source == "oidc" && user.PasswordHash == "" && user.Secret == "" {
		fail(w, http.StatusBadRequest, errors.New("this account must sign in again with SSO"))
		return
	}
	if method == "password" && user.PasswordHash == "" {
		fail(w, http.StatusBadRequest, errors.New("this account has no password; use a verification code or sign in again"))
		return
	}
	if method == "totp" && user.Secret == "" {
		fail(w, http.StatusBadRequest, errors.New("this account has no TOTP secret; use a password or sign in again"))
		return
	}

	now := time.Now()
	keys := []string{loginKey(r, user.Username)}
	if userKey := loginUserKey(user.Username); userKey != "" {
		keys = append(keys, userKey)
	}
	var retryAfter time.Duration
	for _, key := range keys {
		if retry, ok := m.loginGuard.allow(key, now); !ok && retry > retryAfter {
			retryAfter = retry
		}
	}
	if retryAfter > 0 {
		seconds := int(retryAfter.Seconds()) + 1
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		fail(w, http.StatusTooManyRequests, errors.New("too many failed unlock attempts; try again later"))
		return
	}

	var err error
	if method == "totp" {
		_, err = m.Login(user.Username, req.Code)
	} else {
		_, err = m.LoginPassword(user.Username, req.Password)
	}
	if err != nil {
		for _, key := range keys {
			maxFailures := loginMaxFailures
			if strings.HasPrefix(key, "user|") {
				maxFailures = loginMaxUserFailures
			}
			m.loginGuard.fail(key, now, maxFailures)
		}
		fail(w, http.StatusUnauthorized, err)
		return
	}
	for _, key := range keys {
		m.loginGuard.succeed(key)
	}

	record, found := m.sessionInfo(r)
	if !found {
		fail(w, http.StatusUnauthorized, errors.New("a browser session is required"))
		return
	}
	setSessionCookie(w, r, m.newSessionUntil(user.ID, record.expiry, false))
	ok(w, map[string]any{"unlocked": true})
}

func (m *Manager) handleLogout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		All bool `json:"all"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req)
	}
	if req.All {
		if user, _, ok := m.sessionUserState(r); ok {
			_ = m.RevokeSessions(user.ID)
		}
	}
	clearSessionCookie(w)
	ok(w, map[string]any{"authenticated": false})
}

func (m *Manager) requireSessionUser(w http.ResponseWriter, r *http.Request) (User, bool) {
	user, ok := m.sessionUser(r)
	if !ok {
		fail(w, http.StatusUnauthorized, errors.New("a browser session is required"))
		return User{}, false
	}
	return user, true
}

func (m *Manager) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	user, authorized := m.requireSessionUser(w, r)
	if !authorized {
		return
	}
	var req struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	if err := m.ChangePassword(user.ID, req.CurrentPassword, req.NewPassword); err != nil {
		if errors.Is(err, ErrInvalidPassword) {
			fail(w, http.StatusUnauthorized, errors.New("current password is incorrect"))
			return
		}
		fail(w, http.StatusBadRequest, err)
		return
	}
	// Changing a password revokes every old session, including this one; issue
	// a fresh cookie at the new version so the caller stays signed in.
	setSessionCookie(w, r, m.newSession(user.ID))
	ok(w, map[string]any{"updated": true})
}

func (m *Manager) handleListTokens(w http.ResponseWriter, r *http.Request) {
	user, authorized := m.requireSessionUser(w, r)
	if !authorized {
		return
	}
	ok(w, m.ListTokens(user.ID))
}

func (m *Manager) handleCreateToken(w http.ResponseWriter, r *http.Request) {
	user, authorized := m.requireSessionUser(w, r)
	if !authorized {
		return
	}
	var req struct {
		Name      string   `json:"name"`
		Scopes    []string `json:"scopes"`
		ExpiresAt string   `json:"expiresAt"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	raw, token, err := m.CreateToken(user.ID, req.Name, req.Scopes, req.ExpiresAt)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	token.Hash = ""
	ok(w, map[string]any{"token": raw, "info": token})
}

func (m *Manager) handleDeleteToken(w http.ResponseWriter, r *http.Request) {
	user, authorized := m.requireSessionUser(w, r)
	if !authorized {
		return
	}
	if err := m.DeleteToken(user.ID, chi.URLParam(r, "id")); err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	ok(w, map[string]any{"deleted": chi.URLParam(r, "id")})
}

func (m *Manager) handleListUsers(w http.ResponseWriter, r *http.Request) {
	if !m.requireAdmin(w, r) {
		return
	}
	users := m.ListUsers()
	out := make([]map[string]any, 0, len(users))
	for _, user := range users {
		out = append(out, map[string]any{
			"id":              user.ID,
			"username":        user.Username,
			"role":            user.Role,
			"createdAt":       user.CreatedAt,
			"source":          userSource(user),
			"hasPassword":     user.PasswordHash != "",
			"hasTOTP":         user.Secret != "",
			"email":           user.Email,
			"connectionIds":   append([]string{}, user.ConnectionIDs...),
			"connectionRoles": user.ConnectionRoles,
		})
	}
	ok(w, out)
}

func (m *Manager) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	if !m.requireAdmin(w, r) {
		return
	}
	var req struct {
		Username string `json:"username"`
		Role     Role   `json:"role"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	if req.Password != "" {
		user, err := m.CreatePasswordUser(req.Username, req.Role, req.Password)
		if err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
		ok(w, map[string]any{
			"id":          user.ID,
			"username":    user.Username,
			"role":        user.Role,
			"source":      userSource(user),
			"hasPassword": true,
			"hasTOTP":     false,
		})
		return
	}
	id, secret, uri, qr, err := m.BeginUserSetup(req.Username, req.Role)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	ok(w, map[string]any{"id": id, "secret": secret, "otpauthUrl": uri, "qr": qr})
}

func (m *Manager) handleConfirmUser(w http.ResponseWriter, r *http.Request) {
	if !m.requireAdmin(w, r) {
		return
	}
	var req codeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	user, err := m.ConfirmUserSetup(chi.URLParam(r, "id"), req.Code)
	if err != nil {
		if errors.Is(err, ErrInvalidCode) {
			fail(w, http.StatusUnauthorized, err)
			return
		}
		fail(w, http.StatusBadRequest, err)
		return
	}
	ok(w, map[string]any{"id": user.ID, "username": user.Username, "role": user.Role})
}

func (m *Manager) handleUpdateUser(w http.ResponseWriter, r *http.Request) {
	if !m.requireAdmin(w, r) {
		return
	}
	var req struct {
		Role            *Role            `json:"role"`
		Password        string           `json:"password"`
		ConnectionIDs   *[]string        `json:"connectionIds"`
		ConnectionRoles *map[string]Role `json:"connectionRoles"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}
	if req.Role == nil && req.Password == "" && req.ConnectionIDs == nil && req.ConnectionRoles == nil {
		fail(w, http.StatusBadRequest, errors.New("no fields to update"))
		return
	}
	id := chi.URLParam(r, "id")
	role := Role("")
	if req.Role != nil {
		if err := m.UpdateUserRole(id, *req.Role); err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
		role = *req.Role
	}
	if req.Password != "" {
		if err := m.SetUserPassword(id, req.Password); err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
	}
	if req.ConnectionRoles != nil {
		if err := m.UpdateUserConnectionRoles(id, *req.ConnectionRoles); err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
	} else if req.ConnectionIDs != nil {
		if err := m.UpdateUserConnections(id, *req.ConnectionIDs); err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
	}
	ok(w, map[string]any{"id": id, "role": role})
}

func (m *Manager) handleDeleteUser(w http.ResponseWriter, r *http.Request) {
	if !m.requireAdmin(w, r) {
		return
	}
	if err := m.DeleteUser(chi.URLParam(r, "id")); err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	ok(w, map[string]any{"deleted": chi.URLParam(r, "id")})
}
