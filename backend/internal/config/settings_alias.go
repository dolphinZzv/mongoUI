package config

import "errors"

// AliasSettings holds shared display aliases for databases and collections.
// Keys use the form connectionId::database and connectionId::database::collection.
type AliasSettings struct {
	Databases   map[string]string `json:"databases"`
	Collections map[string]string `json:"collections"`
}

func emptyAliases() AliasSettings {
	return AliasSettings{
		Databases:   map[string]string{},
		Collections: map[string]string{},
	}
}

// GetAliases returns a copy of the shared database and collection aliases.
func (s *Settings) GetAliases() AliasSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return copyAliases(s.Aliases)
}

// SetAlias adds, updates or removes (empty alias) one shared alias and persists
// the change. It returns the complete alias maps for the client.
func (s *Settings) SetAlias(kind, connectionID, database, collection, alias string) (AliasSettings, error) {
	var key string
	switch kind {
	case "database":
		if connectionID == "" || database == "" {
			return AliasSettings{}, errors.New("connectionId and database are required")
		}
		key = connectionID + "::" + database
	case "collection":
		if connectionID == "" || database == "" || collection == "" {
			return AliasSettings{}, errors.New("connectionId, database and collection are required")
		}
		key = connectionID + "::" + database + "::" + collection
	default:
		return AliasSettings{}, errors.New("alias kind must be database or collection")
	}

	s.mu.Lock()
	s.ensureMapsLocked()
	if kind == "database" {
		if alias == "" {
			delete(s.Aliases.Databases, key)
		} else {
			s.Aliases.Databases[key] = alias
		}
	} else {
		if alias == "" {
			delete(s.Aliases.Collections, key)
		} else {
			s.Aliases.Collections[key] = alias
		}
	}
	s.mu.Unlock()

	if s.path != "" {
		if err := s.persist(); err != nil {
			return s.GetAliases(), err
		}
	}
	return s.GetAliases(), nil
}

func copyAliases(in AliasSettings) AliasSettings {
	out := emptyAliases()
	for key, value := range in.Databases {
		out.Databases[key] = value
	}
	for key, value := range in.Collections {
		out.Collections[key] = value
	}
	return out
}
