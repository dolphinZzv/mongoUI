package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/pquerna/otp/totp"
	"golang.org/x/crypto/bcrypt"
)

// Enabled reports whether authentication has been configured.
func (m *Manager) Enabled() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.enabled
}

func (m *Manager) adminCount() int {
	count := 0
	for _, user := range m.users {
		if user.Role == RoleAdmin {
			count++
		}
	}
	return count
}

func (m *Manager) userByID(id string) (User, bool) {
	for _, user := range m.users {
		if user.ID == id {
			return user, true
		}
	}
	return User{}, false
}

func (m *Manager) defaultUserID() string {
	for _, user := range m.users {
		if user.Role == RoleAdmin {
			return user.ID
		}
	}
	if len(m.users) > 0 {
		return m.users[0].ID
	}
	return ""
}

// --- setup / login ----------------------------------------------------------

// BeginSetup generates the first (admin) account secret while auth is not yet
// configured.
func (m *Manager) BeginSetup() (secret, uri, qr string, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.users) > 0 || m.enabled {
		return "", "", "", errors.New("authentication is already configured")
	}
	key, err := totp.Generate(totp.GenerateOpts{Issuer: issuerName, AccountName: "admin"})
	if err != nil {
		return "", "", "", err
	}
	m.pending["initial"] = &pendingUser{username: "admin", role: RoleAdmin, secret: key.Secret()}
	if qr, err = qrDataURL(key); err != nil {
		return "", "", "", err
	}
	return key.Secret(), key.URL(), qr, nil
}

// ConfirmSetup validates the pending admin secret and enables authentication.
// It returns the new admin's id.
func (m *Manager) ConfirmSetup(code string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	pending, ok := m.pending["initial"]
	if !ok {
		return "", errors.New("setup has not been started")
	}
	if !totp.Validate(strings.TrimSpace(code), pending.secret) {
		return "", ErrInvalidCode
	}
	user := User{
		ID:        uuid.NewString(),
		Username:  pending.username,
		Secret:    pending.secret,
		Role:      pending.role,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	m.users = append(m.users, user)
	delete(m.pending, "initial")
	m.enabled = true
	if err := m.save(); err != nil {
		// Keep memory consistent with disk so a failed write does not leave a
		// half-created account that disappears on the next restart.
		m.users = m.users[:len(m.users)-1]
		m.enabled = false
		m.pending["initial"] = pending
		return "", err
	}
	return user.ID, nil
}

// SetupWithPassword creates the first (admin) account using a password. It is
// an alternative to the TOTP setup flow and enables authentication immediately.
func (m *Manager) SetupWithPassword(username, password string) (User, error) {
	username = strings.TrimSpace(username)
	if username == "" {
		username = "admin"
	}
	hash, err := hashPassword(password)
	if err != nil {
		return User{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.users) > 0 || m.enabled {
		return User{}, errors.New("authentication is already configured")
	}
	user := User{
		ID:           uuid.NewString(),
		Username:     username,
		PasswordHash: hash,
		Role:         RoleAdmin,
		CreatedAt:    time.Now().UTC().Format(time.RFC3339),
	}
	m.users = append(m.users, user)
	delete(m.pending, "initial")
	m.enabled = true
	if err := m.save(); err != nil {
		m.users = m.users[:len(m.users)-1]
		m.enabled = false
		return User{}, err
	}
	return user, nil
}

// Login validates a username + TOTP code and returns the matching account.
func (m *Manager) Login(username, code string) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.enabled || len(m.users) == 0 {
		return User{Username: "anonymous", Role: RoleAdmin}, nil
	}
	username = strings.TrimSpace(username)
	code = strings.TrimSpace(code)
	if username == "" && len(m.users) == 1 {
		username = m.users[0].Username
	}
	for _, user := range m.users {
		if user.Username != username {
			continue
		}
		// OIDC accounts have no TOTP secret and cannot log in here.
		if user.Secret == "" {
			return User{}, ErrInvalidCode
		}
		if totp.Validate(code, user.Secret) {
			return user, nil
		}
		return User{}, ErrInvalidCode
	}
	return User{}, ErrInvalidCode
}

// LoginPassword validates a username + password and returns the matching
// account. The bcrypt comparison runs outside the manager lock so a slow login
// cannot block other requests.
func (m *Manager) LoginPassword(username, password string) (User, error) {
	m.mu.Lock()
	if !m.enabled || len(m.users) == 0 {
		m.mu.Unlock()
		return User{Username: "anonymous", Role: RoleAdmin}, nil
	}
	username = strings.TrimSpace(username)
	if username == "" && len(m.users) == 1 {
		username = m.users[0].Username
	}
	var user User
	found := false
	for _, candidate := range m.users {
		if candidate.Username == username && candidate.Source != "oidc" {
			user = candidate
			found = true
			break
		}
	}
	m.mu.Unlock()

	if !found || user.PasswordHash == "" {
		// Spend roughly the same time as a real comparison so the response does
		// not reveal whether the username exists.
		_ = bcrypt.CompareHashAndPassword(dummyPasswordHash, []byte(password))
		return User{}, ErrInvalidPassword
	}
	if bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)) != nil {
		return User{}, ErrInvalidPassword
	}
	return user, nil
}

// Methods reports which local sign-in methods are available.
func (m *Manager) Methods() (password, totp bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.enabled {
		return false, false
	}
	for _, user := range m.users {
		if user.Source == "oidc" {
			continue
		}
		if user.PasswordHash != "" {
			password = true
		}
		if user.Secret != "" {
			totp = true
		}
	}
	return password, totp
}

// --- user management --------------------------------------------------------

// ListUsers returns a copy of the accounts (secrets included; the HTTP handler
// strips them).
func (m *Manager) ListUsers() []User {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]User, len(m.users))
	copy(out, m.users)
	return out
}

// CreatePasswordUser creates an active local account with a password.
func (m *Manager) CreatePasswordUser(username string, role Role, password string) (User, error) {
	username = strings.TrimSpace(username)
	if username == "" {
		return User{}, errors.New("username is required")
	}
	if !validRole(role) {
		return User{}, errors.New("invalid role")
	}
	hash, err := hashPassword(password)
	if err != nil {
		return User{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, user := range m.users {
		if strings.EqualFold(user.Username, username) {
			return User{}, errors.New("username already exists")
		}
	}
	for _, pending := range m.pending {
		if strings.EqualFold(pending.username, username) {
			return User{}, errors.New("username already exists")
		}
	}
	user := User{
		ID:           uuid.NewString(),
		Username:     username,
		PasswordHash: hash,
		Role:         role,
		CreatedAt:    time.Now().UTC().Format(time.RFC3339),
	}
	m.users = append(m.users, user)
	if err := m.save(); err != nil {
		m.users = m.users[:len(m.users)-1]
		return User{}, err
	}
	return user, nil
}

// SetUserPassword sets or resets a local account's password. It is used by
// admins and does not require the current password.
func (m *Manager) SetUserPassword(id, password string) error {
	hash, err := hashPassword(password)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != id {
			continue
		}
		if m.users[i].Source == "oidc" {
			return errors.New("OIDC accounts cannot use password login")
		}
		old := m.users[i].PasswordHash
		oldVersion := m.users[i].SessionVersion
		m.users[i].PasswordHash = hash
		m.users[i].SessionVersion++
		if err := m.save(); err != nil {
			m.users[i].PasswordHash = old
			m.users[i].SessionVersion = oldVersion
			return err
		}
		return nil
	}
	return errors.New("account not found")
}

// ChangePassword updates the caller's own password. When a password already
// exists the current one must match; a session alone is enough to add a first
// password to a TOTP-only account.
func (m *Manager) ChangePassword(id, current, next string) error {
	hash, err := hashPassword(next)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != id {
			continue
		}
		if m.users[i].Source == "oidc" {
			return errors.New("OIDC accounts cannot use password login")
		}
		if m.users[i].PasswordHash != "" {
			if bcrypt.CompareHashAndPassword([]byte(m.users[i].PasswordHash), []byte(current)) != nil {
				return ErrInvalidPassword
			}
		}
		old := m.users[i].PasswordHash
		oldVersion := m.users[i].SessionVersion
		m.users[i].PasswordHash = hash
		m.users[i].SessionVersion++
		if err := m.save(); err != nil {
			m.users[i].PasswordHash = old
			m.users[i].SessionVersion = oldVersion
			return err
		}
		return nil
	}
	return errors.New("account not found")
}

// RevokeSessions invalidates every existing browser session for an account.
func (m *Manager) RevokeSessions(userID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != userID {
			continue
		}
		old := m.users[i].SessionVersion
		m.users[i].SessionVersion++
		if err := m.save(); err != nil {
			m.users[i].SessionVersion = old
			return err
		}
		return nil
	}
	return errors.New("account not found")
}

// BeginUserSetup creates a pending account and returns its provisioning data.
func (m *Manager) BeginUserSetup(username string, role Role) (id, secret, uri, qr string, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	username = strings.TrimSpace(username)
	if username == "" {
		return "", "", "", "", errors.New("username is required")
	}
	if !validRole(role) {
		return "", "", "", "", errors.New("invalid role")
	}
	for _, user := range m.users {
		if strings.EqualFold(user.Username, username) {
			return "", "", "", "", errors.New("username already exists")
		}
	}
	for _, pending := range m.pending {
		if strings.EqualFold(pending.username, username) {
			return "", "", "", "", errors.New("username already exists")
		}
	}
	key, err := totp.Generate(totp.GenerateOpts{Issuer: issuerName, AccountName: username})
	if err != nil {
		return "", "", "", "", err
	}
	id = uuid.NewString()
	m.pending[id] = &pendingUser{username: username, role: role, secret: key.Secret()}
	if qr, err = qrDataURL(key); err != nil {
		return "", "", "", "", err
	}
	return id, key.Secret(), key.URL(), qr, nil
}

// ConfirmUserSetup validates the pending account's code and persists it.
func (m *Manager) ConfirmUserSetup(id, code string) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	pending, ok := m.pending[id]
	if !ok {
		return User{}, errors.New("no pending setup for this account")
	}
	if !totp.Validate(strings.TrimSpace(code), pending.secret) {
		return User{}, ErrInvalidCode
	}
	user := User{
		ID:        id,
		Username:  pending.username,
		Secret:    pending.secret,
		Role:      pending.role,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	m.users = append(m.users, user)
	delete(m.pending, id)
	if err := m.save(); err != nil {
		// Roll back the in-memory append when persistence fails; otherwise the
		// account appears in the list until the next restart, then vanishes.
		m.users = m.users[:len(m.users)-1]
		m.pending[id] = pending
		return User{}, err
	}
	return user, nil
}

// UpdateUserRole changes an account's role, keeping at least one admin.
func (m *Manager) UpdateUserRole(id string, role Role) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !validRole(role) {
		return errors.New("invalid role")
	}
	for i := range m.users {
		if m.users[i].ID != id {
			continue
		}
		if m.users[i].Role == RoleAdmin && role != RoleAdmin && m.adminCount() <= 1 {
			return errors.New("cannot remove the last admin")
		}
		oldRole := m.users[i].Role
		m.users[i].Role = role
		if err := m.save(); err != nil {
			m.users[i].Role = oldRole
			return err
		}
		return nil
	}
	return errors.New("account not found")
}

// DeleteUser removes an account, keeping at least one admin.
func (m *Manager) DeleteUser(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != id {
			continue
		}
		if m.users[i].Role == RoleAdmin && m.adminCount() <= 1 {
			return errors.New("cannot delete the last admin")
		}
		removed := m.users[i]
		m.users = append(m.users[:i], m.users[i+1:]...)
		if err := m.save(); err != nil {
			// Put the account back so memory still matches the on-disk state.
			m.users = append(m.users, User{})
			copy(m.users[i+1:], m.users[i:])
			m.users[i] = removed
			return err
		}
		return nil
	}
	return errors.New("account not found")
}

// --- personal access tokens -------------------------------------------------

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// CreateToken issues a scoped personal access token. The raw token is returned
// only from this call; only its hash is stored.
func (m *Manager) CreateToken(userID, name string, scopes []string, expiresAt string) (string, Token, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", Token{}, errors.New("token name is required")
	}
	normalized, err := normalizeScopes(scopes)
	if err != nil {
		return "", Token{}, err
	}
	if expiresAt != "" {
		expiry, err := time.Parse(time.RFC3339, expiresAt)
		if err != nil {
			return "", Token{}, errors.New("expiresAt must be an RFC3339 timestamp")
		}
		if !expiry.After(time.Now()) {
			return "", Token{}, errors.New("expiresAt must be in the future")
		}
		expiresAt = expiry.UTC().Format(time.RFC3339)
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", Token{}, err
	}
	raw := tokenMarker + base64.RawURLEncoding.EncodeToString(buf)
	prefixLen := len(tokenMarker) + 8
	if prefixLen > len(raw) {
		prefixLen = len(raw)
	}
	token := Token{
		ID:        uuid.NewString(),
		Name:      name,
		Prefix:    raw[:prefixLen],
		Hash:      hashToken(raw),
		Scopes:    normalized,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
		ExpiresAt: expiresAt,
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != userID {
			continue
		}
		if !scopesAllowedForRole(m.users[i].Role, normalized) {
			return "", Token{}, errors.New("scopes exceed the account role")
		}
		m.users[i].Tokens = append(m.users[i].Tokens, token)
		if err := m.save(); err != nil {
			m.users[i].Tokens = m.users[i].Tokens[:len(m.users[i].Tokens)-1]
			return "", Token{}, err
		}
		return raw, token, nil
	}
	return "", Token{}, errors.New("account not found")
}

// ListTokens returns a user's tokens without hashes or raw secrets.
func (m *Manager) ListTokens(userID string) []Token {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, user := range m.users {
		if user.ID != userID {
			continue
		}
		out := make([]Token, len(user.Tokens))
		for i, token := range user.Tokens {
			token.Hash = ""
			out[i] = token
		}
		return out
	}
	return nil
}

// DeleteToken revokes one of the user's tokens.
func (m *Manager) DeleteToken(userID, tokenID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.users {
		if m.users[i].ID != userID {
			continue
		}
		for j, token := range m.users[i].Tokens {
			if token.ID != tokenID {
				continue
			}
			previous := m.users[i].Tokens
			remaining := make([]Token, 0, len(previous)-1)
			remaining = append(remaining, previous[:j]...)
			remaining = append(remaining, previous[j+1:]...)
			m.users[i].Tokens = remaining
			if err := m.save(); err != nil {
				m.users[i].Tokens = previous
				return err
			}
			return nil
		}
		return errors.New("token not found")
	}
	return errors.New("account not found")
}
