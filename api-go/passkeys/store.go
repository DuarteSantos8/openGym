/* More than one passkey on a profile (#95).
 *
 * A passkey lives where it was made — Windows Hello on one PC, one phone's keychain, one security
 * key — so a profile that only ever had the passkey it was created with could not be reached from
 * a second device, and "Create profile" there made a new, empty one. These are the bookkeeping
 * rules for more than one, kept out of the routes so they can be tested without a WebAuthn
 * ceremony: which rows belong to whom, what a list may show of them, and the rule that matters
 * most — a profile never loses its last way in.
 *
 * `otherWays` is how many ways besides its passkeys can still sign the profile in (a password, on
 * an instance with password sign-in on). The routes decide that; this only counts.
 *
 * Rows are db.creds entries as @simplewebauthn/server and server.js wrote them: id and publicKey
 * are base64url strings, counter a number, transports an array of short strings, created/lastUsed
 * ISO strings. Nothing here re-encodes those, so existing passkeys keep working.
 */
package passkeys

import (
	"reflect"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"

	"app/core"
)

// MaxPasskeys is far above anyone's real use — a phone, a laptop, a security key or two. What it
// bounds is a signed-in session adding rows to db.json, which is rewritten whole on every save.
const MaxPasskeys = 20

const NameMax = 40

// PasskeyName is a label someone typed: control characters out, runs of whitespace folded, capped.
// Empty means no name, and the app shows a numbered "Passkey n" instead.
//
// Invisible format characters go too. The device redeeming a code names its own passkey, and the
// owner and the admin read that name: a right-to-left override (U+202E) turns the rest of it
// around, so a passkey could be made to read like another one. The two joiners stay, since emoji
// sequences and several scripts (Devanagari and Arabic among them) need them to render.
func PasskeyName(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	clean := make([]rune, 0, len(s))
	for _, r := range s {
		switch {
		case r <= 0x1f || r == 0x7f:
			clean = append(clean, ' ')
		case r == 0x200c || r == 0x200d:
			clean = append(clean, r)
		case unicode.Is(unicode.Cf, r):
			// dropped
		default:
			clean = append(clean, r)
		}
	}
	// FieldsFunc trims and folds runs of whitespace in one pass, as .trim() after /\s+/g does.
	name := strings.Join(strings.FieldsFunc(string(clean), jsSpace), " ")
	// shortcut: the cap counts runes where JS .slice counts UTF-16 units, so a name of astral
	// characters may end a character or two longer; upgrade only if a name must match Node exactly.
	if r := []rune(name); len(r) > NameMax {
		name = string(r[:NameMax])
	}
	return name
}

// jsSpace is JavaScript's \s, which is wider than Go's.
func jsSpace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', 0x00a0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff:
		return true
	}
	return r >= 0x2000 && r <= 0x200a
}

// TransportsOf: `transports` comes from the browser that made the passkey, which is to say from
// the request. It is handed back to browsers as a hint, so only a short list of short words is kept.
func TransportsOf(v any) []string {
	a, _ := v.(core.Arr)
	out := []string{}
	for _, x := range a {
		s, ok := x.(string)
		if !ok || len(utf16.Encode([]rune(s))) > 16 {
			continue
		}
		out = append(out, s)
		if len(out) == 8 {
			break
		}
	}
	return out
}

// ListPasskeys is what the owner sees of their passkeys: never the public key, which nothing on
// screen needs.
func ListPasskeys(db core.Obj, userID string) []core.Obj {
	out := []core.Obj{}
	for _, c := range core.Records(db["creds"]) {
		if core.Str(c, "userId") != userID {
			continue
		}
		out = append(out, core.Obj{
			"id":   c["id"],
			"name": orNull(c["name"]),
			// Passkeys made before these fields existed have neither; the list leaves the line out.
			"created":    orNull(c["created"]),
			"lastUsed":   orNull(c["lastUsed"]),
			"transports": TransportsOf(c["transports"]),
		})
	}
	return out
}

// AddPasskeyRecord stores one verified credential as db.creds row, or says why not.
func AddPasskeyRecord(db core.Obj, userID string, cred core.Obj) core.Obj {
	creds := core.List(db, "creds") // db.creds = db.creds || []
	if creds == nil {
		creds = core.Arr{}
	}
	db["creds"] = creds
	id := cred["id"]
	for _, c := range core.Records(creds) {
		if reflect.DeepEqual(c["id"], id) {
			return core.Obj{"error": "credential already registered", "code": "credential-exists"}
		}
	}
	mine := 0
	for _, c := range core.Records(creds) {
		if core.Str(c, "userId") == userID {
			mine++
		}
	}
	if mine >= MaxPasskeys {
		return core.Obj{"error": "a profile can have at most " + core.JSNumber(MaxPasskeys) + " passkeys", "code": "passkey-limit"}
	}
	row := core.Obj{
		"userId":     userID,
		"counter":    float64(0),
		"transports": TransportsOf(cred["transports"]),
		"created":    isoNow(),
	}
	// Missing fields are left out, as JSON.stringify drops undefined ones.
	if v, ok := cred["id"]; ok {
		row["id"] = v
	}
	if v, ok := cred["publicKey"]; ok {
		row["publicKey"] = v
	}
	if core.Truthy(cred["counter"]) {
		row["counter"] = cred["counter"]
	}
	if core.Truthy(cred["created"]) {
		row["created"] = cred["created"]
	}
	if name := PasskeyName(cred["name"]); name != "" {
		row["name"] = name
	}
	db["creds"] = append(creds, row)
	return core.Obj{"ok": true, "row": row}
}

// RenamePasskeyRecord names one of the user's passkeys; an empty name clears it.
func RenamePasskeyRecord(db core.Obj, userID, credID string, name any) core.Obj {
	for _, c := range core.Records(core.List(db, "creds")) {
		if !sameCred(c, userID, credID) {
			continue
		}
		if clean := PasskeyName(name); clean != "" {
			c["name"] = clean
		} else {
			delete(c, "name")
		}
		return core.Obj{"ok": true, "row": c}
	}
	return core.Obj{"error": "passkey not found", "code": "not-found"}
}

// PasskeyRemovalRefused is why removing `credID` would be refused, or nil when it could go: not
// this profile's, or its last way in — the last passkey goes only while something else
// (`otherWays`) can still sign it in. On its own so a route can ask before it asks the owner for
// proof, and again, through RemovePasskeyRecord, once the proof is in.
func PasskeyRemovalRefused(db core.Obj, userID, credID string, otherWays int) core.Obj {
	found, mine := false, 0
	for _, c := range core.Records(core.List(db, "creds")) {
		if core.Str(c, "userId") == userID {
			mine++
		}
		if sameCred(c, userID, credID) {
			found = true
		}
	}
	if !found {
		return core.Obj{"error": "passkey not found", "code": "not-found"}
	}
	if mine-1+otherWays < 1 {
		return core.Obj{"error": "this passkey is the only way into this profile", "code": "last-way-in"}
	}
	return nil
}

// RemovePasskeyRecord deletes one row, unless PasskeyRemovalRefused would refuse it.
func RemovePasskeyRecord(db core.Obj, userID, credID string, otherWays int) core.Obj {
	if refused := PasskeyRemovalRefused(db, userID, credID, otherWays); refused != nil {
		return refused
	}
	creds := core.List(db, "creds")
	out := make(core.Arr, 0, len(creds))
	var row core.Obj
	for _, x := range creds {
		c, ok := x.(core.Obj)
		if ok && sameCred(c, userID, credID) && row == nil {
			row = c
			continue
		}
		out = append(out, x)
	}
	db["creds"] = out
	return core.Obj{"ok": true, "row": row}
}

// sameCred is `c.id === credId && c.userId === userId`.
func sameCred(c core.Obj, userID, credID string) bool {
	return core.Str(c, "userId") == userID && reflect.DeepEqual(c["id"], any(credID))
}

// orNull is `v || null`, which the list shows as no name or never used.
func orNull(v any) any {
	if core.Truthy(v) {
		return v
	}
	return nil
}

// isoNow is new Date().toISOString(): UTC, milliseconds, Z.
func isoNow() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }
