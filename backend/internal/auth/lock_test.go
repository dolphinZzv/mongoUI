package auth

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func cookieFrom(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	for _, cookie := range rec.Result().Cookies() {
		if cookie.Name == cookieName {
			return cookie.Value
		}
	}
	t.Fatal("response did not set a session cookie")
	return ""
}

func requestWithCookie(token string) *http.Request {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
	return req
}

func TestLockUnlockWithPassword(t *testing.T) {
	m := newTestManager(t)
	user, err := m.SetupWithPassword("admin", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	unlocked := m.newSession(user.ID)

	lockReq := httptest.NewRequest(http.MethodPost, "/api/auth/lock", nil)
	lockReq.AddCookie(&http.Cookie{Name: cookieName, Value: unlocked})
	lockRec := httptest.NewRecorder()
	m.handleLock(lockRec, lockReq)
	if lockRec.Code != http.StatusOK {
		t.Fatalf("lock status = %d: %s", lockRec.Code, lockRec.Body.String())
	}
	locked := cookieFrom(t, lockRec)
	if locked == unlocked {
		t.Fatal("lock did not replace the session token")
	}
	record, ok := m.parseSession(locked)
	if !ok || !record.locked {
		t.Fatalf("locked token = %#v ok=%v", record, ok)
	}
	if _, ok := m.requestAccess(requestWithCookie(locked)); ok {
		t.Fatal("locked session still authorized data requests")
	}
	if _, ok := m.sessionUser(requestWithCookie(locked)); ok {
		t.Fatal("locked session still resolved to a user")
	}

	statusReq := httptest.NewRequest(http.MethodGet, "/api/auth/status", nil)
	statusReq.AddCookie(&http.Cookie{Name: cookieName, Value: locked})
	statusRec := httptest.NewRecorder()
	m.handleStatus(statusRec, statusReq)
	var envelope struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(statusRec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data["authenticated"] != true || envelope.Data["locked"] != true {
		t.Fatalf("status while locked = %#v", envelope.Data)
	}
	if envelope.Data["username"] != "admin" {
		t.Fatalf("status username = %v", envelope.Data["username"])
	}

	unlock := func(password string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/unlock",
			strings.NewReader(`{"method":"password","password":`+strconvQuote(password)+`}`))
		req.AddCookie(&http.Cookie{Name: cookieName, Value: locked})
		rec := httptest.NewRecorder()
		m.handleUnlock(rec, req)
		return rec
	}
	if rec := unlock("wrong password"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong password unlock = %d: %s", rec.Code, rec.Body.String())
	}
	rec := unlock("correct horse battery")
	if rec.Code != http.StatusOK {
		t.Fatalf("unlock status = %d: %s", rec.Code, rec.Body.String())
	}
	fresh := cookieFrom(t, rec)
	record, ok = m.parseSession(fresh)
	if !ok || record.locked {
		t.Fatalf("fresh token = %#v ok=%v", record, ok)
	}
	if _, ok := m.requestAccess(requestWithCookie(fresh)); !ok {
		t.Fatal("unlocked session should authorize data requests")
	}
}

func TestLockUnlockWithTOTP(t *testing.T) {
	m := newTestManager(t)
	secret, _, _, err := m.BeginSetup()
	if err != nil {
		t.Fatal(err)
	}
	userID, err := m.ConfirmSetup(newCode(t, secret))
	if err != nil {
		t.Fatal(err)
	}
	unlocked := m.newSession(userID)

	lockReq := httptest.NewRequest(http.MethodPost, "/api/auth/lock", nil)
	lockReq.AddCookie(&http.Cookie{Name: cookieName, Value: unlocked})
	lockRec := httptest.NewRecorder()
	m.handleLock(lockRec, lockReq)
	locked := cookieFrom(t, lockRec)

	unlockReq := httptest.NewRequest(http.MethodPost, "/api/auth/unlock",
		strings.NewReader(`{"method":"totp","code":"`+newCode(t, secret)+`"}`))
	unlockReq.AddCookie(&http.Cookie{Name: cookieName, Value: locked})
	unlockRec := httptest.NewRecorder()
	m.handleUnlock(unlockRec, unlockReq)
	if unlockRec.Code != http.StatusOK {
		t.Fatalf("unlock status = %d: %s", unlockRec.Code, unlockRec.Body.String())
	}
	if _, ok := m.requestAccess(requestWithCookie(cookieFrom(t, unlockRec))); !ok {
		t.Fatal("TOTP unlock did not restore access")
	}
}

func TestLockRequiresSession(t *testing.T) {
	m := newTestManager(t)
	if _, err := m.SetupWithPassword("admin", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	m.handleLock(rec, httptest.NewRequest(http.MethodPost, "/api/auth/lock", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("lock without session = %d, want 401", rec.Code)
	}
	rec = httptest.NewRecorder()
	m.handleUnlock(rec, httptest.NewRequest(http.MethodPost, "/api/auth/unlock",
		strings.NewReader(`{"password":"correct horse battery"}`)))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unlock without session = %d, want 401", rec.Code)
	}
}

func strconvQuote(value string) string {
	data, _ := json.Marshal(value)
	return string(data)
}

func TestLockAndUnlockRoutes(t *testing.T) {
	m := newTestManager(t)
	user, err := m.SetupWithPassword("admin", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	router := m.Routes()
	token := m.newSession(user.ID)

	lockReq := httptest.NewRequest(http.MethodPost, "/lock", nil)
	lockReq.AddCookie(&http.Cookie{Name: cookieName, Value: token})
	lockRec := httptest.NewRecorder()
	router.ServeHTTP(lockRec, lockReq)
	if lockRec.Code != http.StatusOK {
		t.Fatalf("POST /lock = %d: %s", lockRec.Code, lockRec.Body.String())
	}
	locked := cookieFrom(t, lockRec)

	// The data API rejects the locked token.
	guarded := m.Middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	rec := httptest.NewRecorder()
	guarded.ServeHTTP(rec, requestWithCookie(locked))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("data API with locked token = %d, want 401", rec.Code)
	}

	statusReq := httptest.NewRequest(http.MethodGet, "/status", nil)
	statusReq.AddCookie(&http.Cookie{Name: cookieName, Value: locked})
	statusRec := httptest.NewRecorder()
	router.ServeHTTP(statusRec, statusReq)
	if statusRec.Code != http.StatusOK {
		t.Fatalf("GET /status = %d: %s", statusRec.Code, statusRec.Body.String())
	}
	var envelope struct {
		Data AuthStatusPayload `json:"data"`
	}
	if err := json.Unmarshal(statusRec.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if !envelope.Data.Authenticated || !envelope.Data.Locked {
		t.Fatalf("locked status = %#v", envelope.Data)
	}

	unlockReq := httptest.NewRequest(http.MethodPost, "/unlock",
		strings.NewReader(`{"method":"password","password":"correct horse battery"}`))
	unlockReq.AddCookie(&http.Cookie{Name: cookieName, Value: locked})
	unlockRec := httptest.NewRecorder()
	router.ServeHTTP(unlockRec, unlockReq)
	if unlockRec.Code != http.StatusOK {
		t.Fatalf("POST /unlock = %d: %s", unlockRec.Code, unlockRec.Body.String())
	}
	fresh := cookieFrom(t, unlockRec)
	rec = httptest.NewRecorder()
	guarded.ServeHTTP(rec, requestWithCookie(fresh))
	if rec.Code != http.StatusOK {
		t.Fatalf("data API after unlock = %d, want 200", rec.Code)
	}
}

type AuthStatusPayload struct {
	Authenticated bool `json:"authenticated"`
	Locked        bool `json:"locked"`
}
