// Package tokens ports api/tokens.js: scoped access tokens (docs/API_TOKENS.md), a key a person
// makes in Settings for one program (an AI client over MCP, a planner, a script) that reaches only
// what they ticked, never more than the profile itself may do, and nothing outside that profile.
//
//	CreateToken(db, user, opts)      → the token (shown once) and its row
//	FindToken(db, token, ownerOf)    → row or nil, compared in constant time
//	ScopedState(S, scopes)           → the part of a document a token may read
//	MergeScoped(cur, sent, scopes)   → the stored document with the token's write in it, or a
//	                                   *ScopeError naming the first key it may not write
//
// A token is `ogt_` and 256 random bits. Only its SHA-256 is stored (db.apiTokens[].h), so a copy
// of db.json holds nothing that works. Like a watch link it carries the account's session version:
// "sign out everywhere", a new password, a disabled or deleted account end it with every session.
// It never stands in for a session: ReadSession does not know it, so no route but the token routes
// answers to it, and none of those is an admin, trainer or account route.
//
// Scopes use the categories of trainer sharing (trainers/scopes.js), each `off`, `view` or
// `apply` (no `suggest`: a program has nobody to ask). What a category covers in the document is
// KeyCategory below; a key no category names is a setting, readable by any token that reads
// anything and writable by none, and the keys in never are not handed to any token at all.
package tokens

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"app/core"
)

// TokenPrefix starts every token's value.
const TokenPrefix = "ogt_"

// TokenLevels is what a scope can be, weakest first.
var TokenLevels = []string{"off", "view", "apply"}

// Category is one category a token can hold, with the most it can reach. Photos, nutrition and the
// derived trainer numbers are not offered: a program has no use for them here.
type Category struct {
	ID  string `json:"id"`
	Max string `json:"max"`
}

// TokenCategories is every category a token can hold (server.js sends it to Settings).
var TokenCategories = []Category{
	{ID: "workouts", Max: "apply"},
	{ID: "plans", Max: "apply"},
	{ID: "bodyweight", Max: "apply"},
	{ID: "measurements", Max: "apply"},
	{ID: "notes", Max: "view"},
}

// TokenCategoryIDs is the categories by id, in the order they are listed.
var TokenCategoryIDs = func() []string {
	ids := make([]string, len(TokenCategories))
	for i, c := range TokenCategories {
		ids[i] = c.ID
	}
	return ids
}()

// TokensMax is the most tokens one profile may hold.
const TokensMax = 10

// TokenDays is how long a token may live, in days. 0: until revoked.
var TokenDays = []float64{7, 30, 90, 365, 0}

// DefaultDays is how long a token lives when the request names no days.
const DefaultDays = 90

// TokenKinds are the tokens that are not made in Settings for a program: `calendar` is the token
// behind one calendar feed address (integrations/calendar.js). It is listed with the others and
// revoked like them, but no token route takes it, and the feed route takes nothing else.
var TokenKinds = []string{"calendar"}

const day = 86400000

// KeyCategory is the document's keys by category. customEx (the profile's own exercises) belongs
// to both workouts and plans: a logged workout or a routine may need a new one.
var KeyCategory = map[string][]string{
	"workouts": {"workouts"}, "exWeights": {"workouts"}, "sessionTargets": {"plans"},
	"customEx": {"workouts", "plans"},
	"routines": {"plans"}, "week": {"plans"}, "dayPlan": {"plans"}, "queue": {"plans"},
	"rotation":     {"plans"},
	"scheduleMode": {"plans"}, "programmes": {"plans"}, "programme": {"plans"},
	"loadKind": {"plans"}, "barWeights": {"plans"},
	"bodyweight": {"bodyweight"}, "targetW": {"bodyweight"}, "rateGoal": {"bodyweight"},
	"measurements": {"measurements"}, "customMeasurements": {"measurements"},
	"measurementEnabled": {"measurements"},
	"dayNotes":           {"notes"}, "exNotes": {"notes"}, "gymNotes": {"notes"},
	"journalFolders":   {"notes"},
	"recoverySessions": {"workouts"}, "activities": {"workouts"},
	// Body facts the Tools page and the strength levels read (v1.4.5): personal, so not a setting
	// that rides along with a plans-only token.
	"heightCm": {"bodyweight", "measurements"}, "birthYear": {"bodyweight", "measurements"},
	"sex": {"bodyweight", "measurements"},
}

// never is never in a token's read, whatever it holds: pictures and videos (their own category, not
// offered), the Coach's conversation, the live workout, linked services, and the server's notes.
// Your own sounds (`sounds`, v1.4.5) are recordings of yours like the photos. A gym check-in card
// (`gymCards`, and `lastGymCardId` naming the one last shown) holds the code that opens the
// turnstile: no category, and no setting either.
var never = map[string]bool{
	"dayPhotos": true, "exMedia": true, "dayForm": true, "avatar": true, "sounds": true,
	"gymCards": true, "lastGymCardId": true, "active": true, "coach": true, "integrations": true,
	"_unstamped": true, "_prior": true, "deleted": true, "edited": true, "undone": true,
}

var neverRe = regexp.MustCompile(`(?i)photo|avatar|video|secret|token|password|integration`)

// book is what the server keeps itself and the token reads along with the document, never writes.
var book = map[string]bool{"_rev": true, "_wid": true, "_wids": true, "_ts": true}

// ScopeError is a refusal the token routes answer as `{error, code}` with Status: a caller mistake
// (400), a key the token may not write (403) or too many tokens (409).
type ScopeError struct {
	Status  int
	Code    string
	Message string
}

func (e *ScopeError) Error() string { return e.Message }

func sha(v string) string {
	sum := sha256.Sum256([]byte("opengym-token:" + v))
	return hex.EncodeToString(sum[:])
}

var hashRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

// SameHash compares two hex digests in constant time; false for anything malformed.
func SameHash(a, b string) bool {
	if !hashRe.MatchString(a) || !hashRe.MatchString(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

var nameJunk = regexp.MustCompile("[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]")

// nameOf is a token's name as stored: control characters and bidi overrides out, trimmed, 40
// characters at most, "API token" when that leaves nothing.
func nameOf(v string) string {
	name := strings.TrimSpace(nameJunk.ReplaceAllString(v, ""))
	if r := []rune(name); len(r) > 40 {
		name = string(r[:40])
	}
	if name == "" {
		return "API token"
	}
	return name
}

// rank is how much a level allows; an unknown level ranks as `off`.
func rank(lv string) int {
	for i, l := range TokenLevels {
		if l == lv {
			return i
		}
	}
	return 0
}

// CleanTokenScopes is a clean scope map: every token category present, each capped at what it can
// reach.
func CleanTokenScopes(input core.Obj) core.Obj {
	out := core.Obj{}
	for _, c := range TokenCategories {
		want := "off"
		if lv, ok := input[c.ID].(string); ok && slices.Contains(TokenLevels, lv) {
			want = lv
		}
		out[c.ID] = TokenLevels[min(rank(want), rank(c.Max))]
	}
	return out
}

// GrantsNothing is a token that holds no category at all.
func GrantsNothing(scopes core.Obj) bool {
	for _, id := range TokenCategoryIDs {
		if rank(core.Str(scopes, id)) != 0 {
			return false
		}
	}
	return true
}

// Allows is whether scopes hold category at level or more.
func Allows(scopes core.Obj, category, level string) bool {
	return slices.Contains(TokenCategoryIDs, category) &&
		rank(core.Str(scopes, category)) >= rank(level)
}

var daysText = func() string {
	parts := make([]string, len(TokenDays))
	for i, d := range TokenDays {
		parts[i] = core.JSNumber(d)
	}
	return strings.Join(parts, ", ")
}()

// prune drops rows that are not a token and the expired ones.
func prune(db core.Obj, now float64) {
	keep := core.Arr{}
	for _, r := range core.Records(db["apiTokens"]) {
		if _, ok := r["h"].(string); !ok {
			continue
		}
		if core.Truthy(r["exp"]) && core.Num(r, "exp") <= now {
			continue
		}
		keep = append(keep, r)
	}
	db["apiTokens"] = keep
}

// CreateOptions is createToken's `{ name, scopes, days, kind, evict }`.
type CreateOptions struct {
	Name   string              // text(), as the route read it; cleaned by the token
	Scopes core.Obj            // what the person ticked; cleaned and capped
	Days   any                 // 7, 30, 90, 365 or 0 (until revoked); nil is DefaultDays
	Kind   string              // one of TokenKinds
	Evict  func(core.Obj) bool // rows that may make room at TokensMax, the least recently used first
}

// CreateToken makes a new token for user. Past TokensMax the profile is told no rather than losing
// one silently. It returns the token (shown once) and its stored row.
func CreateToken(db, user core.Obj, opts CreateOptions, now ...float64) (string, core.Obj, error) {
	at := nowOr(now)
	prune(db, at)
	clean := CleanTokenScopes(opts.Scopes)
	if GrantsNothing(clean) {
		return "", nil, &ScopeError{Status: 400, Code: "nothing-granted",
			Message: "a token needs at least one thing it may see"}
	}
	uid, sv := core.Str(user, "id"), core.SessionVersion(user)
	// Ended by an earlier session version: dead for good, so they make room.
	rows, mine := core.Records(db["apiTokens"]), 0
	keep := make([]core.Obj, 0, len(rows))
	for _, r := range rows {
		if core.Str(r, "userId") == uid {
			if n, ok := r["sv"].(float64); !ok || n != sv {
				continue
			}
			mine++
		}
		keep = append(keep, r)
	}
	db["apiTokens"] = objs(keep)
	if mine >= TokensMax && opts.Evict != nil {
		best := -1
		for i, r := range keep {
			if core.Str(r, "userId") != uid || !opts.Evict(r) {
				continue
			}
			if best < 0 || usedOrCreated(r) < usedOrCreated(keep[best]) {
				best = i
			}
		}
		if best >= 0 {
			keep = append(keep[:best:best], keep[best+1:]...)
			db["apiTokens"] = objs(keep)
			mine--
		}
	}
	if mine >= TokensMax {
		return "", nil, &ScopeError{Status: 409, Code: "too-many",
			Message: fmt.Sprintf("at most %d tokens per profile: revoke one first", TokensMax)}
	}
	d := float64(DefaultDays)
	if opts.Days != nil {
		n, ok := jsNumber(opts.Days)
		if !ok {
			return "", nil, &ScopeError{Status: 400, Code: "bad-days",
				Message: "days must be one of " + daysText}
		}
		d = n
	}
	if !slices.Contains(TokenDays, d) {
		return "", nil, &ScopeError{Status: 400, Code: "bad-days",
			Message: "days must be one of " + daysText}
	}
	token := TokenPrefix + randomB64()
	row := core.Obj{
		"id": "t_" + randomHex(6), "userId": uid, "sv": sv, "h": sha(token),
		// The first characters after the prefix, so a list can tell two tokens apart. Six of 43
		// base64url characters say nothing useful about the other 37.
		"hint": token[len(TokenPrefix) : len(TokenPrefix)+6],
		"name": nameOf(opts.Name), "scopes": clean, "created": at,
		"exp": nil, "used": nil,
	}
	if d != 0 {
		row["exp"] = at + d*day
	}
	if slices.Contains(TokenKinds, opts.Kind) {
		row["kind"] = opts.Kind
	}
	list, _ := db["apiTokens"].(core.Arr)
	db["apiTokens"] = append(list, row)
	return token, row, nil
}

// FindToken is the live token row a presented value stands for, or nil. ownerOf(userId) is the
// account, or nil when it may not sign in. Every stored row is compared, in constant time, so the
// answer takes as long for a near miss as for a stranger's value.
func FindToken(db core.Obj, token string, ownerOf func(string) core.Obj, now ...float64) core.Obj {
	if !strings.HasPrefix(token, TokenPrefix) || len(token) != len(TokenPrefix)+43 {
		return nil
	}
	h := sha(token)
	var hit core.Obj
	for _, r := range core.Records(db["apiTokens"]) {
		if SameHash(core.Str(r, "h"), h) {
			hit = r
		}
	}
	if hit == nil {
		return nil
	}
	at := nowOr(now)
	if core.Truthy(hit["exp"]) && core.Num(hit, "exp") <= at {
		return nil
	}
	// aexp: a connector's access token, which lives a day and is renewed with its refresh token
	// (oauth.js) while the connection itself runs until exp.
	if core.Truthy(hit["aexp"]) && core.Num(hit, "aexp") <= at {
		return nil
	}
	owner := ownerOf(core.Str(hit, "userId"))
	if owner == nil || core.Bool(owner, "disabled") {
		return nil
	}
	if sv, ok := hit["sv"].(float64); !ok || sv != core.SessionVersion(owner) {
		return nil
	}
	return hit
}

// RotateToken is a new value for an existing token row (the connector's refresh, oauth.js): the old
// value stops working at once, the row (its id, scopes, end and history) stays. It returns the new
// value.
func RotateToken(row core.Obj) string {
	token := TokenPrefix + randomB64()
	row["h"] = sha(token)
	row["hint"] = token[len(TokenPrefix) : len(TokenPrefix)+6]
	return token
}

// TouchToken marks a token used; true when that is worth a save (at most once a minute).
func TouchToken(row core.Obj, now ...float64) bool {
	at := nowOr(now)
	if core.Truthy(row["used"]) && at-core.Num(row, "used") < 60000 {
		return false
	}
	row["used"] = at
	return true
}

// ListTokens is a profile's tokens as Settings lists them: no hash. Expired ones, and those an
// earlier session version (sign out everywhere, a new password) ended, are not listed.
func ListTokens(db, user core.Obj, now ...float64) []core.Obj {
	at, sv := nowOr(now), core.SessionVersion(user)
	out := []core.Obj{}
	for _, r := range core.Records(db["apiTokens"]) {
		if core.Str(r, "userId") != core.Str(user, "id") {
			continue
		}
		if n, ok := r["sv"].(float64); !ok || n != sv {
			continue
		}
		if core.Truthy(r["exp"]) && core.Num(r, "exp") <= at {
			continue
		}
		out = append(out, listed(r))
	}
	return out
}

// listed is one row as Settings shows it.
func listed(r core.Obj) core.Obj {
	scopes := core.Obj{}
	maps.Copy(scopes, core.Sub(r, "scopes"))
	o := core.Obj{"scopes": scopes, "exp": nil, "used": nil}
	for _, k := range []string{"id", "name", "hint", "created"} {
		if v := r[k]; v != nil {
			o[k] = v
		}
	}
	if core.Truthy(r["exp"]) {
		o["exp"] = r["exp"]
	}
	if core.Truthy(r["used"]) {
		o["used"] = r["used"]
	}
	if core.Truthy(r["kind"]) {
		o["kind"] = r["kind"]
	}
	// Made by an assistant's connector sign-in: which assistant (claude, chatgpt, gemini, other).
	if c := core.Sub(r, "connector"); c != nil {
		assistant := core.Str(c, "assistant")
		if assistant == "" {
			assistant = "other"
		}
		o["connector"] = core.Obj{"assistant": assistant, "client": core.Str(c, "name")}
	}
	return o
}

// RevokeTokens revokes one token (`id`), or all of a profile's (empty id). It returns the rows that
// went.
func RevokeTokens(db core.Obj, userId, id string) []core.Obj {
	gone := []core.Obj{}
	keep := core.Arr{}
	for _, r := range core.Records(db["apiTokens"]) {
		if core.Str(r, "userId") == userId && (id == "" || core.Str(r, "id") == id) {
			gone = append(gone, r)
			continue
		}
		keep = append(keep, r)
	}
	db["apiTokens"] = keep
	return gone
}

/* ---------- what a token sees and writes ---------- */

type keyKind int

const (
	keyNever    keyKind = iota // : no token gets it, whatever it holds
	keyBook                    // : the server's own bookkeeping, read along and never written
	keySetting                 // : a setting, read-only and read by any token that reads anything
	keyCategory                // : the keys of one or more token categories
)

// keyClass is the categories a key belongs to; keySetting for a setting and keyNever for a key no
// token gets.
func keyClass(k string) (keyKind, []string) {
	if never[k] || neverRe.MatchString(k) {
		return keyNever, nil
	}
	if book[k] {
		return keyBook, nil
	}
	// Own keys only: `constructor` or `__proto__` sent in a document names no category.
	if c, ok := KeyCategory[k]; ok {
		return keyCategory, c
	}
	return keySetting, nil
}

func anyAllows(scopes core.Obj, cats []string, level string) bool {
	for _, c := range cats {
		if Allows(scopes, c, level) {
			return true
		}
	}
	return false
}

func readable(k string, scopes core.Obj) bool {
	switch kind, cats := keyClass(k); kind {
	case keyNever:
		return false
	case keyCategory:
		return anyAllows(scopes, cats, "view")
	default:
		return anyAllows(scopes, TokenCategoryIDs, "view")
	}
}

func writable(k string, scopes core.Obj) bool {
	kind, cats := keyClass(k)
	return kind == keyCategory && anyAllows(scopes, cats, "apply")
}

// CategoriesOf is the categories a key belongs to (for the sharing log), or none.
func CategoriesOf(k string) []string {
	if kind, cats := keyClass(k); kind == keyCategory {
		return cats
	}
	return []string{}
}

// ScopedState is the part of document S a token with scopes may read. A read-only setting rides
// along.
func ScopedState(S, scopes core.Obj) core.Obj {
	out := core.Obj{}
	for k, v := range S {
		if readable(k, scopes) {
			out[k] = v
		}
	}
	return out
}

// ReadCategories is the categories a token at scopes may read, as the sharing log names them.
func ReadCategories(scopes core.Obj) []string {
	out := []string{}
	for _, id := range TokenCategoryIDs {
		if Allows(scopes, id, "view") {
			out = append(out, id)
		}
	}
	return out
}

// same is JSON.stringify(base[k]) === JSON.stringify(v). A key base does not hold is `undefined`,
// which never equals a value the client sent.
func same(base core.Obj, k string, v any) bool {
	b, ok := base[k]
	if !ok {
		return false
	}
	x, err1 := core.Marshal(b)
	y, err2 := core.Marshal(v)
	return err1 == nil && err2 == nil && bytes.Equal(x, y)
}

// quoted is JSON.stringify(k), cut at 60 characters as tokens.js cuts it.
func quoted(k string) string {
	q, err := core.Marshal(k)
	if err != nil || len(q) <= 60 {
		return string(q)
	}
	return string(q[:60])
}

// MergeScoped is the document after a token's write: a copy of cur with every key sent carries that
// the token may write put in. A key it may only read has to come back as it is (a client sends the
// document it was given), and is then ignored; a key it may not write and changed, or one it could
// never have read, is refused. Bookkeeping keys are the server's and are ignored. It returns the
// next document and the categories it touched.
func MergeScoped(cur core.Obj, sent any, scopes core.Obj) (core.Obj, []string, error) {
	s, ok := sent.(core.Obj)
	if !ok {
		return nil, nil, &ScopeError{Status: 400, Code: "bad-state", Message: "state must be an object"}
	}
	base := cur
	if base == nil {
		base = core.Obj{}
	}
	next := core.Clone(base)
	touched, seen := []string{}, map[string]bool{}
	for _, k := range slices.Sorted(maps.Keys(s)) {
		v := s[k]
		if book[k] {
			continue
		}
		if writable(k, scopes) {
			if same(base, k, v) {
				continue
			}
			next[k] = core.Clone(v)
			for _, c := range KeyCategory[k] {
				if Allows(scopes, c, "apply") && !seen[c] {
					seen[c] = true
					touched = append(touched, c)
				}
			}
			continue
		}
		if readable(k, scopes) && same(base, k, v) {
			continue
		}
		return nil, nil, &ScopeError{Status: 403, Code: "scope",
			Message: "this token may not change " + quoted(k)}
	}
	return next, touched, nil
}

/* ---------- small helpers ---------- */

func nowOr(now []float64) float64 {
	if len(now) > 0 {
		return now[0]
	}
	return core.NowMs()
}

// usedOrCreated is `(r.used || r.created)`.
func usedOrCreated(r core.Obj) float64 {
	if core.Truthy(r["used"]) {
		return core.Num(r, "used")
	}
	return core.Num(r, "created")
}

// objs turns a []Record back into a decoded-JSON list.
func objs(rows []core.Obj) core.Arr {
	a := make(core.Arr, 0, len(rows))
	for _, r := range rows {
		a = append(a, r)
	}
	return a
}

func randomB64() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// jsNumber is Number(v) for the values a request body carries.
// shortcut: no hex/binary/Infinity forms of Number(), until a client sends one as days.
func jsNumber(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case string:
		if strings.TrimSpace(x) == "" {
			return 0, true
		}
		n, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return n, err == nil
	}
	return 0, false
}
