package agent

import (
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sort"
	"time"

	"mongoui/internal/ai"
	"mongoui/internal/config"
)

const maxSavedConversations = 500

// StoredConversation is the server-persisted transcript and model history for a
// conversation. Transcript messages are opaque frontend JSON so UI steps and
// proposals survive a reload or another device.
type StoredConversation struct {
	ID        string           `json:"id"`
	Owner     string           `json:"owner"`
	Title     string           `json:"title,omitempty"`
	Messages  json.RawMessage  `json:"messages,omitempty"`
	History   []ai.ChatMessage `json:"history,omitempty"`
	CreatedAt string           `json:"createdAt"`
	UpdatedAt string           `json:"updatedAt"`
}

// ConversationSummary is the lightweight list entry returned by the API.
type ConversationSummary struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

type conversationFile struct {
	Conversations []StoredConversation `json:"conversations"`
}

// ConfigureLocal enables encrypted server-side persistence for conversations.
// An empty path disables disk persistence (useful in tests).
func (m *Manager) ConfigureLocal(path string, cipher *config.Cipher) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.storePath = path
	m.cipher = cipher
	m.saved = map[string]*StoredConversation{}
	if path == "" {
		return
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if !os.IsNotExist(err) {
			log.Printf("agent conversations: read %s: %v", path, err)
		}
		return
	}
	text := string(data)
	if cipher != nil {
		decrypted, err := cipher.Decrypt(text)
		if err != nil {
			log.Printf("agent conversations: decrypt %s: %v", path, err)
			return
		}
		text = decrypted
	}
	var file conversationFile
	if err := json.Unmarshal([]byte(text), &file); err != nil {
		log.Printf("agent conversations: decode %s: %v", path, err)
		return
	}
	for i := range file.Conversations {
		conv := file.Conversations[i]
		if conv.ID == "" {
			continue
		}
		m.saved[conv.ID] = &conv
	}
}

func (m *Manager) persistLocked() {
	if m.storePath == "" {
		return
	}
	file := conversationFile{Conversations: make([]StoredConversation, 0, len(m.saved))}
	for _, conv := range m.saved {
		file.Conversations = append(file.Conversations, *conv)
	}
	sort.Slice(file.Conversations, func(i, j int) bool {
		return file.Conversations[i].UpdatedAt < file.Conversations[j].UpdatedAt
	})
	raw, err := json.Marshal(file)
	if err != nil {
		log.Printf("agent conversations: encode: %v", err)
		return
	}
	payload := string(raw)
	if m.cipher != nil {
		encrypted, err := m.cipher.Encrypt(payload)
		if err != nil {
			log.Printf("agent conversations: encrypt: %v", err)
			return
		}
		payload = encrypted
	}
	if err := os.MkdirAll(filepath.Dir(m.storePath), 0o755); err != nil {
		log.Printf("agent conversations: mkdir: %v", err)
		return
	}
	tmp := m.storePath + ".tmp"
	if err := os.WriteFile(tmp, []byte(payload), 0o600); err != nil {
		log.Printf("agent conversations: write: %v", err)
		return
	}
	if err := os.Rename(tmp, m.storePath); err != nil {
		log.Printf("agent conversations: rename: %v", err)
	}
}

func (m *Manager) trimSavedLocked() {
	if len(m.saved) <= maxSavedConversations {
		return
	}
	type entry struct {
		id string
		at string
	}
	entries := make([]entry, 0, len(m.saved))
	for id, conv := range m.saved {
		entries = append(entries, entry{id: id, at: conv.UpdatedAt})
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].at < entries[j].at })
	for i := 0; i < len(entries)-maxSavedConversations; i++ {
		delete(m.saved, entries[i].id)
	}
}

// SaveConversation creates or updates the server-side transcript for a
// conversation owned by owner.
func (m *Manager) SaveConversation(id, owner, title string, messages json.RawMessage) (StoredConversation, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now().UTC().Format(time.RFC3339)
	conv := m.saved[id]
	if conv != nil && conv.Owner != owner {
		return StoredConversation{}, errors.New("conversation belongs to another account")
	}
	if conv == nil {
		if session, ok := m.sessions[id]; ok && session.Owner != owner {
			return StoredConversation{}, errors.New("conversation belongs to another account")
		}
		conv = &StoredConversation{ID: id, Owner: owner, CreatedAt: now}
		m.saved[id] = conv
	}
	if title != "" {
		conv.Title = title
	}
	if len(messages) > 0 {
		conv.Messages = append(json.RawMessage(nil), messages...)
	}
	if session, ok := m.sessions[id]; ok && session.Owner == owner {
		conv.History = session.History()
	}
	conv.UpdatedAt = now
	m.trimSavedLocked()
	m.persistLocked()
	return *conv, nil
}

// GetConversation returns a saved conversation owned by owner.
func (m *Manager) GetConversation(id, owner string) (StoredConversation, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	conv, ok := m.saved[id]
	if !ok || conv.Owner != owner {
		return StoredConversation{}, false
	}
	return *conv, true
}

// ListConversations returns the owner's saved conversations, newest first.
func (m *Manager) ListConversations(owner string) []ConversationSummary {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]ConversationSummary, 0)
	for _, conv := range m.saved {
		if conv.Owner != owner {
			continue
		}
		out = append(out, ConversationSummary{
			ID:        conv.ID,
			Title:     conv.Title,
			CreatedAt: conv.CreatedAt,
			UpdatedAt: conv.UpdatedAt,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	return out
}

// DeleteConversation removes a saved conversation and its live session.
func (m *Manager) DeleteConversation(id, owner string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	conv, ok := m.saved[id]
	if !ok {
		return errors.New("conversation not found")
	}
	if conv.Owner != owner {
		return errors.New("conversation belongs to another account")
	}
	delete(m.saved, id)
	delete(m.sessions, id)
	m.persistLocked()
	return nil
}

// UpdateHistory persists the model history for a server-stored conversation.
func (m *Manager) UpdateHistory(id, owner string, history []ai.ChatMessage) {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now().UTC().Format(time.RFC3339)
	conv := m.saved[id]
	if conv != nil && conv.Owner != owner {
		return
	}
	if conv == nil {
		conv = &StoredConversation{ID: id, Owner: owner, CreatedAt: now}
		m.saved[id] = conv
	}
	conv.History = append([]ai.ChatMessage(nil), history...)
	conv.UpdatedAt = now
	m.trimSavedLocked()
	m.persistLocked()
}
