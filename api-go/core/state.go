package core

import (
	"errors"
	"io/fs"
	"os"
	"regexp"
	"time"
)

var unsafeID = regexp.MustCompile(`[^a-zA-Z0-9_-]`)

// SafeID strips a uid to what may appear in a file name.
func SafeID(uid string) string { return unsafeID.ReplaceAllString(uid, "") }

// StateFile is DATA_DIR/state-<uid>.json, one profile's document.
func StateFile(uid string) string { return Path("state-" + SafeID(uid) + ".json") }

// WatchFile is DATA_DIR/watch-<uid>.json, the watch relay's mailbox of a profile.
func WatchFile(uid string) string { return Path("watch-" + SafeID(uid) + ".json") }

// ReadState is the stored document, or nil (missing or unreadable).
func ReadState(uid string) Obj {
	raw, err := os.ReadFile(StateFile(uid))
	if err != nil {
		return nil
	}
	var v any
	if Unmarshal(raw, &v) != nil {
		return nil
	}
	o, _ := v.(Obj)
	return o
}

// ErrUnreadable is ReadStateStrict's answer for a state file that exists and cannot be read.
var ErrUnreadable = errors.New("state unreadable")

// ReadStateStrict tells no document (nil, nil) from an unreadable one (nil, ErrUnreadable).
func ReadStateStrict(uid string) (Obj, error) {
	raw, err := os.ReadFile(StateFile(uid))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, ErrUnreadable
	}
	var v any
	if Unmarshal(raw, &v) != nil {
		return nil, ErrUnreadable
	}
	o, ok := v.(Obj)
	if !ok {
		// JSON.parse would hand back a non-object; every reader treats it like no record.
		return nil, ErrUnreadable
	}
	return o, nil
}

// ForClient is a stored document as a client gets it: without `_unstamped` and `_prior`.
func ForClient(S Obj) Obj {
	if S == nil {
		return nil
	}
	_, a := S["_unstamped"]
	_, b := S["_prior"]
	if !a && !b {
		return S
	}
	out := make(Obj, len(S))
	for k, v := range S {
		if k != "_unstamped" && k != "_prior" {
			out[k] = v
		}
	}
	return out
}

type cached struct {
	mod  time.Time
	size int64
	hit  time.Time
	S    Obj
}

var (
	stateCache    = map[string]*cached{}
	stateOrder    []string
	stateCacheMax = 64
)

// ReadStateCached is ReadState behind a small cache keyed on the file's mtime and size, for the
// timers that read every profile often. Treat the result as read-only.
func ReadStateCached(uid string) Obj {
	st, err := os.Stat(StateFile(uid))
	if err != nil {
		EvictState(uid)
		return nil
	}
	ttl := time.Duration(EnvNum("STATE_CACHE_TTL_MS", 600000)) * time.Millisecond
	if ttl < 50*time.Millisecond {
		ttl = 50 * time.Millisecond
	}
	now := time.Now()
	for k, v := range stateCache {
		if now.Sub(v.hit) > ttl {
			EvictState(k)
		}
	}
	if c := stateCache[uid]; c != nil && c.mod.Equal(st.ModTime()) && c.size == st.Size() {
		c.hit = now
		touch(uid)
		return c.S
	}
	S := ReadState(uid)
	EvictState(uid)
	stateCache[uid] = &cached{mod: st.ModTime(), size: st.Size(), hit: now, S: S}
	stateOrder = append(stateOrder, uid)
	for len(stateOrder) > stateCacheMax {
		delete(stateCache, stateOrder[0])
		stateOrder = stateOrder[1:]
	}
	return S
}

func touch(uid string) {
	for i, k := range stateOrder {
		if k == uid {
			stateOrder = append(append(stateOrder[:i:i], stateOrder[i+1:]...), uid)
			return
		}
	}
}

// EvictState drops a profile from the cache: every writer of a state file calls it.
func EvictState(uid string) {
	delete(stateCache, uid)
	for i, k := range stateOrder {
		if k == uid {
			stateOrder = append(stateOrder[:i:i], stateOrder[i+1:]...)
			return
		}
	}
}

// WriteState stores a profile's document durably and evicts the cache. The sync rules (revision,
// stamps, write ids) are the caller's: see the sync package's Commit and WriteAs.
func WriteState(uid string, S Obj) error {
	text, err := Marshal(S)
	if err != nil {
		return &HttpError{400, "invalid state"}
	}
	if err := AtomicWrite(StateFile(uid), text, 0); err != nil {
		return err
	}
	EvictState(uid)
	return nil
}

// StateWriteHooks run after every state write, with the stored document before (cur, may be nil)
// and after (next), and the running workout the write carried (active, may be nil). Media's grace
// clock and the integrations' outbox register here. A hook must not fail the write: errors are
// logged by the caller.
var StateWriteHooks []func(uid string, cur, next, active Obj) error

// RunStateWriteHooks calls every hook, logging (never returning) their errors.
func RunStateWriteHooks(uid string, cur, next, active Obj) {
	for _, h := range StateWriteHooks {
		if err := h(uid, cur, next, active); err != nil {
			LogError("state write hook", err)
		}
	}
}
