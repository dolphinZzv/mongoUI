package agent

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"sort"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"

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
	Revision  int64            `json:"revision,omitempty"`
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

type conversationDoc struct {
	ID        string `bson:"_id"`
	Owner     string `bson:"owner"`
	Title     string `bson:"title,omitempty"`
	Messages  string `bson:"messages,omitempty"`
	History   string `bson:"history,omitempty"`
	CreatedAt string `bson:"createdAt"`
	UpdatedAt string `bson:"updatedAt"`
	Revision  int64  `bson:"revision"`
}

func conversationToDoc(conv *StoredConversation) (conversationDoc, error) {
	history, err := json.Marshal(conv.History)
	if err != nil {
		return conversationDoc{}, err
	}
	return conversationDoc{
		ID:        conv.ID,
		Owner:     conv.Owner,
		Title:     conv.Title,
		Messages:  string(conv.Messages),
		History:   string(history),
		CreatedAt: conv.CreatedAt,
		UpdatedAt: conv.UpdatedAt,
		Revision:  conv.Revision,
	}, nil
}

func conversationFromDoc(doc conversationDoc) (*StoredConversation, error) {
	conv := &StoredConversation{
		ID:        doc.ID,
		Owner:     doc.Owner,
		Title:     doc.Title,
		CreatedAt: doc.CreatedAt,
		UpdatedAt: doc.UpdatedAt,
		Revision:  doc.Revision,
	}
	if doc.Messages != "" {
		conv.Messages = json.RawMessage(doc.Messages)
	}
	if doc.History != "" {
		if err := json.Unmarshal([]byte(doc.History), &conv.History); err != nil {
			return nil, err
		}
	}
	return conv, nil
}

// SetCollection switches conversation persistence to the coordination
// collection so multiple instances share transcripts and revisions.
func (m *Manager) SetCollection(coll *mongo.Collection) {
	if coll == nil {
		return
	}
	m.mu.Lock()
	m.coll = coll
	m.saved = map[string]*StoredConversation{}
	m.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, _ = coll.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "owner", Value: 1}, {Key: "updatedAt", Value: -1}},
		Options: options.Index().SetName("agent_conversations_owner_updated"),
	})
}

// fetchSavedConversationLocked reads one conversation from the coordination
// collection. Caller must hold m.mu.
func (m *Manager) fetchSavedConversationLocked(id string) (*StoredConversation, error) {
	if m.coll == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var doc conversationDoc
	err := m.coll.FindOne(ctx, bson.M{"_id": id}).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return conversationFromDoc(doc)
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
	return m.SaveConversationIfRevision(id, owner, title, messages, nil)
}

// SaveConversationIfRevision saves the transcript only when the stored
// revision still matches expected (when non-nil), preventing two browser tabs
// from silently overwriting each other's conversation.
func (m *Manager) SaveConversationIfRevision(id, owner, title string, messages json.RawMessage, expectedRevision *int64) (StoredConversation, error) {
	m.mu.Lock()
	if m.coll != nil {
		coll := m.coll
		if session, ok := m.sessions[id]; ok && session.Owner != owner {
			m.mu.Unlock()
			return StoredConversation{}, errors.New("conversation belongs to another account")
		}
		session, hasSession := m.sessions[id]
		var history []ai.ChatMessage
		if hasSession {
			history = session.History()
		}
		m.mu.Unlock()
		return m.saveConversationCollection(coll, id, owner, title, messages, expectedRevision, history, hasSession)
	}
	defer m.mu.Unlock()
	now := time.Now().UTC().Format(time.RFC3339)
	conv := m.saved[id]
	if conv != nil && conv.Owner != owner {
		return StoredConversation{}, errors.New("conversation belongs to another account")
	}
	if conv != nil && expectedRevision != nil && conv.Revision != *expectedRevision {
		return StoredConversation{}, errors.New("conversation was updated in another tab; reload to get the latest version")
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
	conv.Revision++
	m.trimSavedLocked()
	m.persistLocked()
	return *conv, nil
}

func (m *Manager) saveConversationCollection(
	coll *mongo.Collection,
	id, owner, title string,
	messages json.RawMessage,
	expectedRevision *int64,
	history []ai.ChatMessage,
	hasSession bool,
) (StoredConversation, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	now := time.Now().UTC().Format(time.RFC3339)

	var existing conversationDoc
	err := coll.FindOne(ctx, bson.M{"_id": id}).Decode(&existing)
	found := err == nil
	if err != nil && !errors.Is(err, mongo.ErrNoDocuments) {
		return StoredConversation{}, err
	}
	if found && existing.Owner != owner {
		return StoredConversation{}, errors.New("conversation belongs to another account")
	}
	if found && expectedRevision != nil && existing.Revision != *expectedRevision {
		return StoredConversation{}, errors.New("conversation was updated in another tab; reload to get the latest version")
	}
	if !found && expectedRevision != nil && *expectedRevision != 0 {
		return StoredConversation{}, errors.New("conversation was updated in another tab; reload to get the latest version")
	}

	conv := &StoredConversation{ID: id, Owner: owner, CreatedAt: now, UpdatedAt: now, Revision: 1}
	if found {
		conv.CreatedAt = existing.CreatedAt
		conv.Title = existing.Title
		conv.Messages = json.RawMessage(existing.Messages)
		conv.Revision = existing.Revision + 1
		if parsed, parseErr := conversationFromDoc(existing); parseErr == nil {
			conv.History = parsed.History
		}
	}
	if title != "" {
		conv.Title = title
	}
	if len(messages) > 0 {
		conv.Messages = append(json.RawMessage(nil), messages...)
	}
	if hasSession {
		conv.History = append([]ai.ChatMessage(nil), history...)
	}
	doc, err := conversationToDoc(conv)
	if err != nil {
		return StoredConversation{}, err
	}
	if found {
		res, err := coll.UpdateOne(ctx,
			bson.M{"_id": id, "revision": existing.Revision},
			bson.M{"$set": bson.M{
				"owner": doc.Owner, "title": doc.Title, "messages": doc.Messages,
				"history": doc.History, "updatedAt": doc.UpdatedAt, "revision": doc.Revision,
			}},
		)
		if err != nil {
			return StoredConversation{}, err
		}
		if res.MatchedCount == 0 {
			return StoredConversation{}, errors.New("conversation was updated in another tab; reload to get the latest version")
		}
	} else {
		if _, err := coll.InsertOne(ctx, doc); err != nil {
			if mongo.IsDuplicateKeyError(err) {
				return StoredConversation{}, errors.New("conversation was updated in another tab; reload to get the latest version")
			}
			return StoredConversation{}, err
		}
	}
	return *conv, nil
}

// GetConversation returns a saved conversation owned by owner.
func (m *Manager) GetConversation(id, owner string) (StoredConversation, bool) {
	m.mu.Lock()
	coll := m.coll
	if coll == nil {
		conv, ok := m.saved[id]
		m.mu.Unlock()
		if !ok || conv.Owner != owner {
			return StoredConversation{}, false
		}
		return *conv, true
	}
	m.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var doc conversationDoc
	if err := coll.FindOne(ctx, bson.M{"_id": id}).Decode(&doc); err != nil || doc.Owner != owner {
		return StoredConversation{}, false
	}
	conv, err := conversationFromDoc(doc)
	if err != nil {
		return StoredConversation{}, false
	}
	return *conv, true
}

// ListConversations returns the owner's saved conversations, newest first.
func (m *Manager) ListConversations(owner string) []ConversationSummary {
	m.mu.Lock()
	coll := m.coll
	if coll == nil {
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
		m.mu.Unlock()
		sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
		return out
	}
	m.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cursor, err := coll.Find(ctx, bson.M{"owner": owner},
		options.Find().SetSort(bson.D{{Key: "updatedAt", Value: -1}}).SetLimit(maxSavedConversations))
	if err != nil {
		return []ConversationSummary{}
	}
	defer cursor.Close(ctx)
	var docs []conversationDoc
	if err := cursor.All(ctx, &docs); err != nil {
		return []ConversationSummary{}
	}
	out := make([]ConversationSummary, 0, len(docs))
	for _, doc := range docs {
		out = append(out, ConversationSummary{
			ID:        doc.ID,
			Title:     doc.Title,
			CreatedAt: doc.CreatedAt,
			UpdatedAt: doc.UpdatedAt,
		})
	}
	return out
}

// DeleteConversation removes a saved conversation and its live session.
func (m *Manager) DeleteConversation(id, owner string) error {
	m.mu.Lock()
	coll := m.coll
	if coll != nil {
		m.mu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		res, err := coll.DeleteOne(ctx, bson.M{"_id": id, "owner": owner})
		if err != nil {
			return err
		}
		if res.DeletedCount == 0 {
			var doc conversationDoc
			err := coll.FindOne(ctx, bson.M{"_id": id}).Decode(&doc)
			if errors.Is(err, mongo.ErrNoDocuments) {
				return errors.New("conversation not found")
			}
			if err == nil {
				return errors.New("conversation belongs to another account")
			}
			return err
		}
		m.mu.Lock()
		delete(m.sessions, id)
		delete(m.saved, id)
		m.mu.Unlock()
		return nil
	}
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
	coll := m.coll
	if coll != nil {
		m.mu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		now := time.Now().UTC().Format(time.RFC3339)
		raw, err := json.Marshal(history)
		if err != nil {
			return
		}
		_, err = coll.UpdateOne(ctx,
			bson.M{"_id": id, "owner": owner},
			bson.M{
				"$set":         bson.M{"history": string(raw), "updatedAt": now},
				"$setOnInsert": bson.M{"createdAt": now, "revision": int64(0)},
			},
			options.Update().SetUpsert(true),
		)
		if err != nil {
			log.Printf("agent conversations: update history %s: %v", id, err)
		}
		return
	}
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
