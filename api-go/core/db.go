package core

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	laravel "go.laravel.com"
)

// DB is db.json: every account, passkey and invite. Hold Mu (lock.go) while reading or changing it,
// and call SaveDB after a change, as server.js calls saveDb().
var DB Obj

// Secret is DATA_DIR/secret, the key of every session signature.
var Secret string

func dbFile() string { return filepath.Join(DataDir, "db.json") }

// Path is a file in the data directory.
func Path(parts ...string) string { return filepath.Join(append([]string{DataDir}, parts...)...) }

// loadDB reads db.json. Only a missing file starts empty: an unreadable one is kept aside and
// db.json.bak is used, and with neither readable the server refuses to start (server.js loadDb).
func loadDB() (Obj, error) {
	raw, err := os.ReadFile(dbFile())
	if errors.Is(err, fs.ErrNotExist) {
		return Obj{"users": Arr{}, "creds": Arr{}, "subs": Arr{}, "invites": Arr{}}, nil
	}
	if err != nil {
		return nil, err
	}
	parse := func(b []byte) (Obj, error) {
		var v any
		if err := Unmarshal(b, &v); err != nil {
			return nil, err
		}
		o, ok := v.(Obj)
		if !ok {
			return nil, errors.New("not an object")
		}
		return o, nil
	}
	if o, err := parse(raw); err == nil {
		return o, nil
	} else {
		aside := fmt.Sprintf("%s.unreadable-%d", dbFile(), time.Now().UnixMilli())
		_ = os.WriteFile(aside, raw, 0o600)
		log.Printf("db.json cannot be read (%v); kept a copy as %s", err, filepath.Base(aside))
	}
	bak, err := os.ReadFile(dbFile() + ".bak")
	if err == nil {
		if o, err := parse(bak); err == nil {
			log.Print("db.json: using db.json.bak, the copy of the last save")
			return o, nil
		}
	}
	return nil, errors.New("db.json: no readable db.json.bak either. Refusing to start: restore db.json from a backup")
}

// SaveDB writes db.json (0600, it holds passkey material) and then db.json.bak, durably.
func SaveDB() error {
	text, err := MarshalIndent(DB)
	if err != nil {
		return err
	}
	if err := AtomicWrite(dbFile(), text, 0o600); err != nil {
		return err
	}
	if err := AtomicWrite(dbFile()+".bak", text, 0o600); err != nil {
		log.Print("db.json.bak could not be written ", err)
	}
	return nil
}

// Table is db[name] as a list of records, created empty when missing.
func Table(name string) Arr {
	a, ok := DB[name].(Arr)
	if !ok {
		a = Arr{}
		DB[name] = a
	}
	return a
}

// SetTable replaces db[name] (after a filter, a delete).
func SetTable(name string, a Arr) { DB[name] = a }

// Append adds a record to db[name].
func Append(name string, rec Obj) { DB[name] = append(Table(name), rec) }

// Users is db.users, every entry that is a record.
func Users() []Obj { return Records(Table("users")) }

// UserByID is the user with that id, or nil.
func UserByID(id string) Obj {
	if id == "" {
		return nil
	}
	for _, u := range Users() {
		if Str(u, "id") == id {
			return u
		}
	}
	return nil
}

// IsAdmin: `user.admin === true || ADMIN_UIDS.includes(user.id)`.
func IsAdmin(u Obj) bool {
	if u == nil {
		return false
	}
	if Bool(u, "admin") {
		return true
	}
	id := Str(u, "id")
	for _, a := range AdminUIDs {
		if a == id {
			return true
		}
	}
	return false
}

// OwnerID: the admin flagged owner, else the first ADMIN_UIDS entry with a profile, else the
// oldest admin. Decided on every call, never cached (server.js ownerId).
func OwnerID() string {
	for _, u := range Users() {
		if Bool(u, "owner") && IsAdmin(u) {
			return Str(u, "id")
		}
	}
	for _, id := range AdminUIDs {
		if UserByID(id) != nil {
			return id
		}
	}
	for _, u := range Users() {
		if IsAdmin(u) {
			return Str(u, "id")
		}
	}
	return ""
}

// IsOwner is the one admin the others cannot act on.
func IsOwner(u Obj) bool { return u != nil && IsAdmin(u) && Str(u, "id") == OwnerID() }

// SessionVersion is the user's `sv` counter (0 when never bumped).
func SessionVersion(u Obj) float64 { return Num(u, "sv") }

func loadSecret() error {
	f := Path("secret")
	if _, err := os.Stat(f); errors.Is(err, fs.ErrNotExist) {
		b := make([]byte, 32)
		if _, err := rand.Read(b); err != nil {
			return err
		}
		if err := os.WriteFile(f, []byte(hex.EncodeToString(b)), 0o600); err != nil {
			return err
		}
	}
	raw, err := os.ReadFile(f)
	if err != nil {
		return err
	}
	Secret = strings.TrimSpace(string(raw))
	return nil
}

// Register runs once at start: config, the data directory, the secret and db.json.
func Register(_ *laravel.Registrar) error {
	loadConfig()
	if err := os.MkdirAll(DataDir, 0o755); err != nil {
		return err
	}
	for _, f := range []string{"secret", "db.json", "coach.json"} {
		_ = os.Chmod(Path(f), 0o600)
	}
	if err := loadSecret(); err != nil {
		return err
	}
	db, err := loadDB()
	if err != nil {
		return err
	}
	DB = db
	for _, t := range []string{"users", "creds", "subs", "invites", "deviceLinks"} {
		Table(t)
	}
	for _, f := range onStart {
		if err := f(); err != nil {
			return err
		}
	}
	return nil
}

var onStart []func() error

// OnStart runs f after the config and db.json are loaded (a feature's own files, its timers).
// Call it from an init() in the feature's package.
func OnStart(f func() error) { onStart = append(onStart, f) }

var userRemovers []func(uid string)

// OnRemoveUser registers what server.js's removeAccount does for one package's own data (its files,
// its maps, its rows outside users/creds/subs). Call it from the package's init().
func OnRemoveUser(f func(uid string)) { userRemovers = append(userRemovers, f) }

// RemoveUserData runs every registered remover, holding core.Mu. Like removeAccount's try/catch
// per part, one that fails is logged and the rest still run.
func RemoveUserData(uid string) {
	for _, f := range userRemovers {
		func() {
			defer func() {
				if e := recover(); e != nil {
					LogError("remove user "+uid, e)
				}
			}()
			f(uid)
		}()
	}
}

// RemoveAccount is server.js removeAccount: everything of an account, gone for good. The users row
// goes first, then every package's own part (OnRemoveUser: passkeys, sessions' devices, state and
// watch files, coach, media, integrations, org and sharing log, library), then db.json is saved.
// Both the admin's delete and the account's own end here. Holding core.Mu.
func RemoveAccount(uid string) error {
	kept := Arr{}
	for _, u := range Table("users") {
		if m, ok := u.(Obj); ok && Str(m, "id") == uid {
			continue
		}
		kept = append(kept, u)
	}
	SetTable("users", kept)
	RemoveUserData(uid)
	return SaveDB()
}
