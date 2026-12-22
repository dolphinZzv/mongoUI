package agent

import (
	"errors"
	"sync"
	"time"

	"github.com/google/uuid"
	"go.mongodb.org/mongo-driver/mongo"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

const (
	sessionTTL     = 2 * time.Hour
	maxSessions    = 100
	maxHistorySize = 60
)

// CommandResult is sent back by the browser after executing a client command.
type CommandResult struct {
	OK     bool
	Result string
	Error  string
}

// Session is one chat conversation with its model history and live context.
type Session struct {
	ID      string
	Owner   string
	Updated time.Time
	RunMu   sync.Mutex

	mu      sync.Mutex
	history []ai.ChatMessage
	context map[string]any
}

func (s *Session) History() []ai.ChatMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]ai.ChatMessage(nil), s.history...)
}

func (s *Session) SetHistory(history []ai.ChatMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(history) > maxHistorySize {
		history = history[len(history)-maxHistorySize:]
	}
	s.history = append([]ai.ChatMessage(nil), history...)
}

func (s *Session) Context() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]any, len(s.context))
	for key, value := range s.context {
		out[key] = value
	}
	return out
}

func (s *Session) SetContext(context map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.context = make(map[string]any, len(context))
	for key, value := range context {
		s.context[key] = value
	}
}

// Manager stores chat sessions and pending client-command channels in memory.
type Manager struct {
	mu        sync.Mutex
	sessions  map[string]*Session
	pending   map[string]chan CommandResult
	saved     map[string]*StoredConversation
	storePath string
	cipher    *config.Cipher
	coll      *mongo.Collection
}

func NewManager() *Manager {
	return &Manager{
		sessions: map[string]*Session{},
		pending:  map[string]chan CommandResult{},
		saved:    map[string]*StoredConversation{},
	}
}

func pendingKey(sessionID, commandID string) string {
	return sessionID + "\x00" + commandID
}

func (m *Manager) cleanupLocked(now time.Time) {
	for id, session := range m.sessions {
		if now.Sub(session.Updated) > sessionTTL {
			delete(m.sessions, id)
		}
	}
	if len(m.sessions) < maxSessions {
		return
	}
	var oldestID string
	var oldest time.Time
	for id, session := range m.sessions {
		if oldestID == "" || session.Updated.Before(oldest) {
			oldestID = id
			oldest = session.Updated
		}
	}
	if oldestID != "" {
		delete(m.sessions, oldestID)
	}
}

// GetOrCreate returns the existing session for the owner or creates a new one.
// Reusing another account's conversation id is rejected.
func (m *Manager) GetOrCreate(id, owner string) (*Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	m.cleanupLocked(now)
	if id == "" {
		id = uuid.NewString()
	}
	if existing, ok := m.sessions[id]; ok {
		if existing.Owner != owner {
			return nil, errors.New("conversation belongs to another account")
		}
		existing.Updated = now
		return existing, nil
	}
	session := &Session{ID: id, Owner: owner, Updated: now}
	if saved, ok := m.saved[id]; ok {
		if saved.Owner != owner {
			return nil, errors.New("conversation belongs to another account")
		}
		session.SetHistory(saved.History)
	} else if m.coll != nil {
		if remote, err := m.fetchSavedConversationLocked(id); err == nil && remote != nil {
			if remote.Owner != owner {
				return nil, errors.New("conversation belongs to another account")
			}
			m.saved[id] = remote
			session.SetHistory(remote.History)
		}
	}
	m.sessions[id] = session
	return session, nil
}

// Get returns an existing session owned by owner.
func (m *Manager) Get(id, owner string) (*Session, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	session, ok := m.sessions[id]
	if !ok || session.Owner != owner {
		return nil, false
	}
	session.Updated = time.Now()
	return session, true
}

// RegisterCommand creates the wait channel for a browser client command.
func (m *Manager) RegisterCommand(sessionID, commandID string) chan CommandResult {
	ch := make(chan CommandResult, 1)
	m.mu.Lock()
	m.pending[pendingKey(sessionID, commandID)] = ch
	m.mu.Unlock()
	return ch
}

// ResolveCommand delivers a browser result to the waiting agent turn.
func (m *Manager) ResolveCommand(sessionID, commandID string, result CommandResult) bool {
	m.mu.Lock()
	key := pendingKey(sessionID, commandID)
	ch, ok := m.pending[key]
	if ok {
		delete(m.pending, key)
	}
	m.mu.Unlock()
	if !ok {
		return false
	}
	select {
	case ch <- result:
	default:
	}
	return true
}

// CancelCommand removes a pending command channel (used on timeout/cancel).
func (m *Manager) CancelCommand(sessionID, commandID string) {
	m.mu.Lock()
	delete(m.pending, pendingKey(sessionID, commandID))
	m.mu.Unlock()
}
