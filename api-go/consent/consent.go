/* Versioned consent texts and the one record format both the trainer feature and the shared
 * library write (docs/TRAINERS.md, docs/dev/SHARED-LIBRARY-API.md). The English text is the
 * canonical one: the app shows its translation, and the record says which version and hash of
 * the canonical text was agreed to, plus the language it was read in.
 */
package consent

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"regexp"
	"strconv"

	"app/core"
)

// Text is one consent text.
type Text struct {
	// V is bumped whenever a text changes in meaning. Old records keep the version they were given.
	V    int
	Text string
}

// Texts is CONSENT_TEXTS, keyed by kind.
var Texts = map[string]Text{
	"trainer": {V: 1, Text: "You are letting this trainer see the categories marked here, and change the ones marked suggest or apply. " +
		"If the trainer works for a gym, its gym lead sees the categories in the gym lead row, never more than view. " +
		"You can change this or disconnect any time, and it stops working the moment you do. " +
		"Every look and every change is written to your sharing log, which only you can read."},
	"lead": {V: 1, Text: "You are joining this gym. Its gym lead sees your name and the categories you mark here, never more than view. " +
		"You can change this or leave the gym any time, and it stops working the moment you do."},
	"library": {V: 1, Text: "This is public to everyone on this server: everyone with an account here can see it, try it and copy it. Your name and the date go with it, always. " +
		"Only share what is yours: something you made, recorded or have the right to pass on. " +
		"The exercise pictures and animations of the built-in library are licensed and can never be shared. " +
		"You can stop sharing any time; copies people already took stay with them."},
}

// Kinds is CONSENT_KINDS: every kind, in Texts' order (a new kind goes at the end).
var Kinds = []string{"trainer", "lead", "library"}

// ConsentHash is consentHash: sha256 of the kind, the version and the canonical text, in hex.
func ConsentHash(kind string, v int, text string) string {
	sum := sha256.Sum256([]byte(kind + "\n" + strconv.Itoa(v) + "\n" + text))
	return hex.EncodeToString(sum[:])
}

// CurrentConsent is currentConsent: what the app needs to show and later prove a consent (kind,
// version, hash, canonical text), or nil for a kind that does not exist.
func CurrentConsent(kind string) core.Obj {
	c, ok := Texts[kind]
	if !ok {
		return nil
	}
	return core.Obj{"kind": kind, "v": float64(c.V), "hash": ConsentHash(kind, c.V, c.Text), "text": c.Text}
}

// ConsentCurrent is consentCurrent: whether what the client says it showed (decoded JSON, with v
// and hash) is the current text. Anything else is a 409 for the caller, with the current text, so
// the app can show it again.
func ConsentCurrent(kind string, given any) bool {
	cur := CurrentConsent(kind)
	if cur == nil || given == nil {
		return false
	}
	g, ok := given.(core.Obj)
	if !ok {
		return false
	}
	v, ok := g["v"].(float64)
	return ok && v == core.Num(cur, "v") && core.Str(g, "hash") == core.Str(cur, "hash")
}

var langRE = regexp.MustCompile(`^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$`)

// RecordInput is consentRecord's argument.
type RecordInput struct {
	Kind      string
	MemberID  string
	SubjectID string
	Scopes    core.Obj // nil when the kind has none
	Lang      string   // what the client read it in; anything odd is recorded as "en"
	Now       float64  // at, ms
}

// ConsentRecord is consentRecord: a consent record, the same shape for every kind:
// {id, kind, memberId, subjectId, v, hash, lang, scopes?, at, revokedAt}.
func ConsentRecord(in RecordInput) core.Obj {
	cur := CurrentConsent(in.Kind)
	if cur == nil {
		panic("consent: unknown kind " + in.Kind) // the JS throws too; a record without a version is worse
	}
	lang := "en"
	if langRE.MatchString(in.Lang) {
		lang = in.Lang
	}
	rec := core.Obj{
		"id":        "c_" + randomID(),
		"kind":      in.Kind,
		"memberId":  in.MemberID,
		"subjectId": in.SubjectID,
		"v":         cur["v"],
		"hash":      cur["hash"],
		"lang":      lang,
		"at":        in.Now,
		"revokedAt": nil,
	}
	if in.Scopes != nil {
		rec["scopes"] = core.Clone(in.Scopes) // a copy: the caller keeps its own
	}
	return rec
}

// randomID is crypto.randomBytes(9).toString('base64url').
func randomID() string {
	b := make([]byte, 9)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
