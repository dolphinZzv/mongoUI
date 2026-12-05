package api

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
)

// databaseUserRole is one entry of a MongoDB user's roles array.
type databaseUserRole struct {
	Role string `json:"role" bson:"role"`
	DB   string `json:"db" bson:"db"`
}

type createDatabaseUserRequest struct {
	User     string             `json:"user"`
	Password string             `json:"password"`
	Database string             `json:"database"`
	Roles    []databaseUserRole `json:"roles"`
}

type updateDatabaseUserRequest struct {
	Database string              `json:"database"`
	Roles    *[]databaseUserRole `json:"roles"`
	Password *string             `json:"password"`
}

// clusterWideRoles are built-in roles that live in the admin database. When a
// caller omits the role's database we point it at admin instead of the user's
// own database, which is where MongoDB defines these roles.
var clusterWideRoles = map[string]bool{
	"readAnyDatabase":      true,
	"readWriteAnyDatabase": true,
	"userAdminAnyDatabase": true,
	"dbAdminAnyDatabase":   true,
	"clusterAdmin":         true,
	"clusterManager":       true,
	"clusterMonitor":       true,
	"hostManager":          true,
	"backup":               true,
	"restore":              true,
	"root":                 true,
	"__system":             true,
}

// listDatabaseUsers lists users in one database (?db=name) or across every
// database (no db parameter, using usersInfo.forAllDBs on admin).
func (a *API) listDatabaseUsers(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) {
		return
	}
	client, err := a.client(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}

	database, err := normalizeUserDatabase(r.URL.Query().Get("db"))
	if err != nil {
		badRequest(w, err)
		return
	}

	ctx, cancel := withTimeout(r)
	defer cancel()

	var command bson.D
	if strings.TrimSpace(r.URL.Query().Get("db")) == "" {
		// Listing every user requires userAdminAnyDatabase (or equivalent).
		// Callers with a narrower privilege can pass ?db= to stay scoped.
		command = bson.D{{Key: "usersInfo", Value: bson.D{{Key: "forAllDBs", Value: true}}}}
		database = "admin"
	} else {
		command = bson.D{{Key: "usersInfo", Value: 1}}
	}

	var result struct {
		Users []bson.D `bson:"users"`
	}
	if err := client.Database(database).RunCommand(ctx, command).Decode(&result); err != nil {
		a.databaseUserErr(w, err)
		return
	}
	if result.Users == nil {
		result.Users = []bson.D{}
	}
	raw, err := toExtJSON(bson.D{{Key: "users", Value: result.Users}})
	if err != nil {
		serverError(w, err)
		return
	}
	ok(w, raw)
}

func (a *API) createDatabaseUser(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) || !a.requireWrite(w, r) {
		return
	}
	client, err := a.client(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}

	var req createDatabaseUserRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	user := strings.TrimSpace(req.User)
	if user == "" {
		badRequest(w, errors.New("username is required"))
		return
	}
	if req.Password == "" {
		badRequest(w, errors.New("password is required"))
		return
	}
	database, err := normalizeUserDatabase(req.Database)
	if err != nil {
		badRequest(w, err)
		return
	}
	roles, err := normalizeUserRoles(req.Roles, database)
	if err != nil {
		badRequest(w, err)
		return
	}

	command := bson.D{
		{Key: "createUser", Value: user},
		{Key: "pwd", Value: req.Password},
		{Key: "roles", Value: roles},
	}

	ctx, cancel := withTimeout(r)
	defer cancel()
	if err := client.Database(database).RunCommand(ctx, command).Err(); err != nil {
		a.databaseUserErr(w, err)
		return
	}
	ok(w, map[string]any{"user": user, "database": database})
}

func (a *API) updateDatabaseUser(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) || !a.requireWrite(w, r) {
		return
	}
	client, err := a.client(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}

	user := strings.TrimSpace(chi.URLParam(r, "user"))
	if user == "" {
		badRequest(w, errors.New("username is required"))
		return
	}

	var req updateDatabaseUserRequest
	if err := decodeJSON(r, &req); err != nil {
		badRequest(w, err)
		return
	}
	database, err := normalizeUserDatabase(req.Database)
	if err != nil {
		badRequest(w, err)
		return
	}

	command := bson.D{{Key: "updateUser", Value: user}}
	if req.Roles != nil {
		roles, err := normalizeUserRoles(*req.Roles, database)
		if err != nil {
			badRequest(w, err)
			return
		}
		command = append(command, bson.E{Key: "roles", Value: roles})
	}
	if req.Password != nil && *req.Password != "" {
		command = append(command, bson.E{Key: "pwd", Value: *req.Password})
	}
	if len(command) == 1 {
		badRequest(w, errors.New("provide roles and/or a new password"))
		return
	}

	ctx, cancel := withTimeout(r)
	defer cancel()
	if err := client.Database(database).RunCommand(ctx, command).Err(); err != nil {
		a.databaseUserErr(w, err)
		return
	}
	ok(w, map[string]any{"user": user, "database": database})
}

func (a *API) dropDatabaseUser(w http.ResponseWriter, r *http.Request) {
	if !a.requireAdmin(w, r) || !a.requireWrite(w, r) {
		return
	}
	client, err := a.client(r)
	if err != nil {
		a.dbErr(w, err)
		return
	}

	user := strings.TrimSpace(chi.URLParam(r, "user"))
	if user == "" {
		badRequest(w, errors.New("username is required"))
		return
	}
	database, err := normalizeUserDatabase(r.URL.Query().Get("db"))
	if err != nil {
		badRequest(w, err)
		return
	}

	ctx, cancel := withTimeout(r)
	defer cancel()
	if err := client.Database(database).RunCommand(ctx, bson.D{{Key: "dropUser", Value: user}}).Err(); err != nil {
		a.databaseUserErr(w, err)
		return
	}
	ok(w, map[string]any{"user": user, "database": database})
}

// databaseUserErr maps MongoDB authorization/user errors to useful HTTP status
// codes instead of the generic 400 used for most command failures.
func (a *API) databaseUserErr(w http.ResponseWriter, err error) {
	var commandErr mongo.CommandError
	if errors.As(err, &commandErr) {
		switch commandErr.Code {
		case 13, 18: // Unauthorized, AuthenticationFailed
			fail(w, http.StatusForbidden, fmt.Errorf("MongoDB denied the operation: %s", commandErr.Message))
			return
		case 11: // UserNotFound
			fail(w, http.StatusNotFound, errors.New(commandErr.Message))
			return
		case 51003: // UserAlreadyExists
			fail(w, http.StatusConflict, errors.New(commandErr.Message))
			return
		}
	}
	a.dbErr(w, err)
}

func normalizeUserDatabase(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "admin", nil
	}
	if strings.ContainsRune(name, 0) {
		return "", errors.New("database name contains a null byte")
	}
	return name, nil
}

// normalizeUserRoles validates role entries, defaults their database to the
// user's database (or admin for cluster-wide built-ins), and removes exact
// duplicates.
func normalizeUserRoles(roles []databaseUserRole, defaultDB string) ([]bson.D, error) {
	out := make([]bson.D, 0, len(roles))
	seen := make(map[string]bool, len(roles))
	for _, entry := range roles {
		role := strings.TrimSpace(entry.Role)
		if role == "" {
			return nil, errors.New("role name is required")
		}
		database := strings.TrimSpace(entry.DB)
		if database == "" {
			if clusterWideRoles[role] {
				database = "admin"
			} else {
				database = defaultDB
			}
		}
		key := role + "\x00" + database
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, bson.D{{Key: "role", Value: role}, {Key: "db", Value: database}})
	}
	return out, nil
}
