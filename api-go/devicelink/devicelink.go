/* One-time device links (#95).
 *
 * A signed-in device shows a code, and a QR code of a link that carries it. Another device of the
 * same person redeems it by creating a passkey of its own, and that passkey is what signs it in.
 * For those few minutes the code is the whole credential, so:
 *
 *   - 12 characters from the pairing alphabet (no 0/O/1/I), 60 bits, typed as XXXX-XXXX-XXXX when
 *     the other device cannot scan;
 *   - stored only as a SHA-256, like an admin's reset code: a copy of db.json holds no code that
 *     works. The code is random, so a slow hash would add nothing;
 *   - one per profile, a new one replaces the one before, good for DeviceLinkTTLMs, and gone
 *     with the first passkey made with it. An expired one is dropped the next time links are read.
 *
 * A recovery code (#584) is the same kind of link, made by someone else for a person who has lost
 * every way in: an admin from the dashboard, or the server's own command (recover.js, through the
 * local admin socket). It carries `kind: 'recovery'` and who made it, and lives a day like an
 * admin's password reset code, because it has to reach the person first.
 *
 * Pure bookkeeping on `db.deviceLinks`; the routes, the throttle and the audit are the server's.
 *
 * Records live in db.json, so they are core.Obj: {h, userId, exp, created} and, for a recovery
 * code, {kind, by}. Functions take the db object they change (core.DB in the server), as the JS
 * does, and never save it.
 */
package devicelink

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"reflect"
	"strings"

	"app/core"
)

// DeviceLinkTTLMs is DEVICE_LINK_TTL_MS: long enough to walk to the other device, find the camera
// and sign in; short enough that a code photographed off a screen is dead by the time anyone
// could use it.
const DeviceLinkTTLMs = 10 * 60 * 1000

// RecoveryTTLMs is RECOVERY_TTL_MS: a recovery code is handed over by an admin, by message or in
// person, so it lives a day, like a reset code.
const RecoveryTTLMs = 24 * 3600 * 1000

// 256 is a multiple of 32, so the modulo in MakeLinkCode is unbiased.
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

const length = 12

// MakeLinkCode is makeLinkCode: 12 characters, written XXXX-XXXX-XXXX.
func MakeLinkCode() string {
	b := make([]byte, length)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand does not fail; a missing code must not look like a made one
	}
	raw := make([]byte, length)
	for i, v := range b {
		raw[i] = alphabet[v%byte(len(alphabet))]
	}
	return string(raw[0:4]) + "-" + string(raw[4:8]) + "-" + string(raw[8:])
}

// clean: dashes, spaces and case are how a person types it, not part of it.
func clean(code string) string {
	var b strings.Builder
	b.Grow(len(code))
	for _, r := range strings.ToUpper(code) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// HashLinkCode is hashLinkCode: the SHA-256 of 'opengym-link:' and the cleaned code, in hex. That
// is the only form of a code that is ever stored.
func HashLinkCode(code string) string {
	sum := sha256.Sum256([]byte("opengym-link:" + clean(code)))
	return hex.EncodeToString(sum[:])
}

// SameLink is the JS `===` on two link records: the same record, not an equal copy. The server
// needs it wherever it compares what FindDeviceLink returned with the record it already holds.
func SameLink(a, b core.Obj) bool {
	return reflect.ValueOf(a).Pointer() == reflect.ValueOf(b).Pointer()
}

// links is db.deviceLinks as a list (`db.deviceLinks || []`).
func links(db core.Obj) core.Arr {
	a, _ := db["deviceLinks"].(core.Arr)
	return a
}

func setLinks(db core.Obj, a core.Arr) { db["deviceLinks"] = a }

func prune(db core.Obj, now float64) {
	kept := core.Arr{}
	for _, l := range links(db) {
		o, ok := l.(core.Obj)
		if !ok {
			continue
		}
		if _, ok := o["h"].(string); !ok {
			continue
		}
		if core.Num(o, "exp") > now {
			kept = append(kept, o)
		}
	}
	setLinks(db, kept)
}

// CreateDeviceLink is createDeviceLink: it returns the code (shown once and never stored) and the
// record it saved. `extra` marks a recovery code: {"kind": "recovery", "by": <who made it>}, by
// being an admin's id or 'server'.
func CreateDeviceLink(db core.Obj, userID string, now, ttlMs float64, extra core.Obj) (string, core.Obj) {
	prune(db, now)
	code := MakeLinkCode()
	link := core.Obj{"h": HashLinkCode(code), "userId": userID, "exp": now + ttlMs, "created": now}
	if core.Str(extra, "kind") == "recovery" {
		by := core.Text(extra["by"])
		if !core.Truthy(extra["by"]) {
			by = "server"
		}
		link["kind"] = "recovery"
		link["by"] = by
	}
	kept := core.Arr{}
	for _, l := range links(db) {
		if core.Str(l.(core.Obj), "userId") == userID {
			continue
		}
		kept = append(kept, l)
	}
	setLinks(db, append(kept, link))
	return code, link
}

// FindDeviceLink is findDeviceLink: the live link a code belongs to, or nil. A wrong code, a used
// one and an expired one all look the same from outside. Finding a link does not use it up;
// BurnDeviceLink does.
func FindDeviceLink(db core.Obj, code string, now float64) core.Obj {
	prune(db, now)
	if len(clean(code)) != length {
		return nil
	}
	h, _ := hex.DecodeString(HashLinkCode(code))
	for _, l := range links(db) {
		o, _ := l.(core.Obj)
		stored, _ := hex.DecodeString(core.Str(o, "h"))
		if len(stored) == len(h) && subtle.ConstantTimeCompare(stored, h) == 1 {
			return o
		}
	}
	return nil
}

// BurnDeviceLink is burnDeviceLink: the first passkey made with a link uses it up. It removes the
// record it is given (the one FindDeviceLink returned), not an equal copy.
func BurnDeviceLink(db core.Obj, link core.Obj) {
	kept := core.Arr{}
	for _, l := range links(db) {
		o, _ := l.(core.Obj)
		if !SameLink(o, link) {
			kept = append(kept, l)
		}
	}
	setLinks(db, kept)
}

// DropDeviceLinks is dropDeviceLinks: every unused link of a profile, for the moments its sessions
// end, since an unused link is a way in waiting to be taken. Says whether anything went, so a
// caller can skip a save.
func DropDeviceLinks(db core.Obj, userID string) bool {
	before := links(db)
	kept := core.Arr{}
	for _, l := range before {
		o, _ := l.(core.Obj)
		if core.Str(o, "userId") == userID {
			continue
		}
		kept = append(kept, l)
	}
	setLinks(db, kept)
	return len(kept) != len(before)
}

// RecoveryLinkOf is recoveryLinkOf: the live recovery code of a profile, if any (for the admin
// dashboard: "recovery code until").
func RecoveryLinkOf(db core.Obj, userID string, now float64) core.Obj {
	for _, l := range links(db) {
		o, _ := l.(core.Obj)
		if o == nil {
			continue
		}
		if core.Str(o, "userId") == userID && core.Str(o, "kind") == "recovery" && core.Num(o, "exp") > now {
			return o
		}
	}
	return nil
}
