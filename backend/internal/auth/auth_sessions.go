package auth

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"image/png"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/pquerna/otp"
)

func qrDataURL(key *otp.Key) (string, error) {
	img, err := key.Image(240, 240)
	if err != nil {
		return "", err
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return "", err
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

// --- sessions ---------------------------------------------------------------

// sessionRecord is the state carried by a signed session token. Locked sessions
// stay authenticated at the status endpoint but are rejected by the data API
// until they are unlocked with the account's password or TOTP code.
type sessionRecord struct {
	userID string
	locked bool
	expiry time.Time
}

func (m *Manager) newSession(userID string) string {
	return m.newSessionUntil(userID, time.Now().Add(sessionTTL), false)
}

func (m *Manager) newSessionUntil(userID string, expiry time.Time, locked bool) string {
	version := uint64(0)
	m.mu.Lock()
	if user, ok := m.userByID(userID); ok {
		version = user.SessionVersion
	}
	m.mu.Unlock()
	payload := strconv.FormatInt(expiry.Unix(), 10) + "\n" + userID +
		"\n" + strconv.FormatUint(version, 10)
	if locked {
		payload += "\n1"
	}
	mac := hmac.New(sha256.New, m.sessionKey)
	mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." +
		base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// validSession verifies a token and returns the account id. Legacy tokens that
// only carry an expiry are attributed to the default admin so existing sessions
// survive the upgrade.
func (m *Manager) validSession(token string) (string, bool) {
	record, ok := m.parseSession(token)
	if !ok {
		return "", false
	}
	return record.userID, true
}

func (m *Manager) parseSession(token string) (sessionRecord, bool) {
	parts := strings.SplitN(token, ".", 2)
	if len(parts) != 2 {
		return sessionRecord{}, false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return sessionRecord{}, false
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return sessionRecord{}, false
	}
	mac := hmac.New(sha256.New, m.sessionKey)
	mac.Write(payload)
	if !hmac.Equal(signature, mac.Sum(nil)) {
		return sessionRecord{}, false
	}
	expiryText, rest, _ := strings.Cut(string(payload), "\n")
	userID, rest, _ := strings.Cut(rest, "\n")
	versionText, lockedText, _ := strings.Cut(rest, "\n")
	expiry, err := strconv.ParseInt(expiryText, 10, 64)
	if err != nil || time.Now().Unix() >= expiry {
		return sessionRecord{}, false
	}
	if lockedText != "" && lockedText != "1" {
		return sessionRecord{}, false
	}
	if userID == "" {
		m.mu.Lock()
		userID = m.defaultUserID()
		m.mu.Unlock()
	}
	if userID == "" {
		return sessionRecord{}, false
	}
	version := uint64(0)
	if versionText != "" {
		version, err = strconv.ParseUint(versionText, 10, 64)
		if err != nil {
			return sessionRecord{}, false
		}
	}
	m.mu.Lock()
	user, found := m.userByID(userID)
	m.mu.Unlock()
	if !found || user.SessionVersion != version {
		return sessionRecord{}, false
	}
	return sessionRecord{
		userID: userID,
		locked: lockedText == "1",
		expiry: time.Unix(expiry, 0),
	}, true
}

func (m *Manager) sessionInfo(r *http.Request) (sessionRecord, bool) {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return sessionRecord{}, false
	}
	return m.parseSession(cookie.Value)
}

func (m *Manager) sessionUserID(r *http.Request) (string, bool) {
	record, ok := m.sessionInfo(r)
	if !ok || record.locked {
		return "", false
	}
	return record.userID, true
}

func bearerToken(r *http.Request) string {
	header := strings.TrimSpace(r.Header.Get("Authorization"))
	parts := strings.Fields(header)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}

func setSessionCookie(w http.ResponseWriter, r *http.Request, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
		MaxAge:   int(sessionTTL.Seconds()),
	})
}

func clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1,
	})
}
