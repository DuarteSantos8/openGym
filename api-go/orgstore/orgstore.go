/* Studios, roles and sharing grants: DATA_DIR/org.json (docs/TRAINERS.md).
 *
 * One small document held in memory and written through on every change (temp-then-rename, plus
 * org.json.bak like db.json). permissions reads this in-memory copy on every request, so a
 * disconnect or a removed trainer counts from the very next request; nothing about a grant is
 * ever copied into a session.
 *
 *   gyms[]         { id, name, contact, created, disabled }
 *   staff[]        { gymId, userId, role: 'lead'|'trainer', since, until, source? }
 *   trainers[]     { userId, since, until, source? }          free trainers, allowed by an admin
 *   memberships[]  { gymId, userId, since, until }
 *   grants[]       { id, memberId, kind: 'trainer'|'lead', granteeId, gymId, scopes, status,
 *                    pairId?, consentId, created, updated, endedAt?, endedBy? }
 *   consents[]     consent records
 *   codes[]        { id, hash, kind: 'trainer'|'gym', ownerId, gymId, uses, maxUses, expires,
 *                    created, revokedAt }
 *
 * A studio grant whose trainer left the gym carries `offerUntil`: until then the member can keep the
 * trainer privately (StayPrivate), after it ExpireOffers ends the grant.
 *
 * A grant is 'pending' until the trainer confirms it, then 'active', then 'ended' (by either side).
 * Pausing is never stored: a grant whose trainer left the gym, or whose gym is disabled, simply
 * fails the check in permissions, and comes back if the trainer is re-added.
 */
package orgstore

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io/fs"
	"log"
	"os"
	"strings"

	"app/consent"
	"app/core"
	"app/permissions"
	"app/scopes"
)

const (
	day = 86400000.0
	// OfferDays is how long a member has to answer "stay connected privately?" (design 3.5).
	OfferDays = 30
	// codeAlphabet: 32 symbols, no 0/O/1/I.
	codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

// lists is LISTS: the document's arrays, everything but v.
var lists = []string{"gyms", "staff", "trainers", "memberships", "grants", "consents", "codes"}

func empty() core.Obj {
	o := core.Obj{"v": float64(1)}
	for _, k := range lists {
		o[k] = core.Arr{}
	}
	return o
}

func newID(prefix string) string {
	b := make([]byte, 9)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return prefix + base64.RawURLEncoding.EncodeToString(b)
}

// OrgError is a refusal the caller can act on. server.js answers it as
// json(status, {error: message, code, ...extra}).
type OrgError struct {
	Status  int
	Code    string
	Message string
	Extra   core.Obj
}

func (e *OrgError) Error() string { return e.Message }

// APIError is the JSON answer server.js gives an OrgError.
func (e *OrgError) APIError() *core.APIError {
	body := core.Obj{"error": e.Message, "code": e.Code}
	for k, v := range e.Extra {
		body[k] = v
	}
	return &core.APIError{Status: e.Status, Body: body}
}

// Unwrap lets core.Fail answer it: errors.As finds the *core.APIError.
func (e *OrgError) Unwrap() error { return e.APIError() }

func orgErr(status int, code, msg string, extra ...core.Obj) *OrgError {
	e := &OrgError{Status: status, Code: code, Message: msg}
	if len(extra) > 0 {
		e.Extra = extra[0]
	}
	return e
}

// MakeCode is `TR-ABCDE-FGHJK` (a trainer's) or `GY-...` (a gym's join code), 50 random bits. Only
// its hash is stored. The optional prefix defaults to "TR".
func MakeCode(prefix ...string) string {
	p := "TR"
	if len(prefix) > 0 {
		p = prefix[0]
	}
	b := make([]byte, 10)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	var s strings.Builder
	for i := 0; i < 10; i++ {
		s.WriteByte(codeAlphabet[b[i]&31])
	}
	out := s.String()
	return p + "-" + out[:5] + "-" + out[5:]
}

// NormalizeCode is what was typed, the way it was printed: case, spaces, dashes and the TR/GY
// prefix do not matter. "" when it is not a code (the JS returns null).
func NormalizeCode(v string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(v) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	s := b.String()
	if len(s) == 12 && (strings.HasPrefix(s, "TR") || strings.HasPrefix(s, "GY")) {
		s = s[2:]
	}
	if len(s) != 10 {
		return ""
	}
	return s
}

func codeHash(norm string) string {
	sum := sha256.Sum256([]byte("trainer-code:" + norm))
	return hex.EncodeToString(sum[:])
}

// Options is createOrgStore's argument. File "" keeps the document in memory (tests).
type Options struct {
	File     string
	Now      func() float64 // Date.now; nil takes core.NowMs
	LeadMode string         // TRAINERS_LEAD_ACCESS
}

// Store is one org.json, held in memory. Its methods expect core.Mu held, like every route.
type Store struct {
	file string
	now  func() float64
	lead string
	doc  core.Obj
}

var _ permissions.Org = (*Store)(nil)

// Create opens the store (createOrgStore). Only a missing file starts empty: an unreadable one is
// kept aside and org.json.bak is used, and with neither readable it is an error, as at boot.
func Create(opts Options) (*Store, error) {
	s := &Store{file: opts.File, now: opts.Now, lead: scopes.LeadModeOf(opts.LeadMode)}
	if s.now == nil {
		s.now = core.NowMs
	}
	doc, err := s.load()
	if err != nil {
		return nil, err
	}
	s.doc = doc
	return s, nil
}

func (s *Store) load() (core.Obj, error) {
	if s.file == "" {
		return empty(), nil
	}
	raw, err := os.ReadFile(s.file)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return empty(), nil
		}
		return nil, err
	}
	parse := func(b []byte) (core.Obj, error) {
		var v any
		if err := core.Unmarshal(b, &v); err != nil {
			return nil, err
		}
		o, ok := v.(core.Obj)
		if !ok {
			return nil, errors.New("not an object")
		}
		return o, nil
	}
	if o, err := parse(raw); err == nil {
		return fill(o), nil
	} else {
		aside := s.file + ".unreadable-" + core.JSNumber(s.now())
		// A copy, so the damaged file stays where it is for a human to look at.
		_ = os.WriteFile(aside, raw, 0o600)
		log.Printf("org.json cannot be read (%v); trying org.json.bak", err)
	}
	// Without either file nobody shares anything until it is restored, which is the safe way to fail.
	if bak, err := os.ReadFile(s.file + ".bak"); err == nil {
		if o, err := parse(bak); err == nil {
			return fill(o), nil
		}
	}
	return empty(), nil
}

func fill(v core.Obj) core.Obj {
	for _, k := range lists {
		if _, ok := v[k].(core.Arr); !ok {
			v[k] = core.Arr{}
		}
	}
	v["v"] = float64(1)
	return v
}

func (s *Store) save() error {
	if s.file == "" {
		return nil
	}
	text, err := core.Marshal(s.doc)
	if err != nil {
		return err
	}
	if err := core.AtomicWrite(s.file, text, 0o600); err != nil {
		return err
	}
	if err := core.AtomicWrite(s.file+".bak", text, 0o600); err != nil {
		core.LogError("org.json.bak could not be written", err)
	}
	return nil
}

// mutate is every change's way in: on an error nothing is written and the copy in memory is put
// back.
func mutate[T any](s *Store, fn func() (T, error)) (T, error) {
	before := core.Clone(s.doc)
	out, err := fn()
	if err == nil {
		err = s.save()
	}
	if err != nil {
		s.doc = before
		var zero T
		return zero, err
	}
	return out, nil
}

func (s *Store) push(k string, v core.Obj) {
	s.doc[k] = append(core.List(s.doc, k), v)
}

func live(r core.Obj) bool { return !core.Truthy(r["until"]) }

// nullable is `v || null` for an id that may be absent (a free trainer's gymId).
func nullable(v string) any {
	if v == "" {
		return nil
	}
	return v
}

// objOrNil keeps a missing object nil for a helper that takes `any` (JS null, not a typed nil).
func objOrNil(o core.Obj) any {
	if o == nil {
		return nil
	}
	return o
}

// Get is the whole document: what permissions reads on every call.
func (s *Store) Get() core.Obj { return s.doc }

// LeadMode is the server's lead switch (row, mirror, none).
func (s *Store) LeadMode() string { return s.lead }

func (s *Store) Gym(gid string) core.Obj {
	for _, g := range core.Records(s.doc["gyms"]) {
		if core.Str(g, "id") == gid {
			return g
		}
	}
	return nil
}

// ActiveGym is the gym unless it is disabled.
func (s *Store) ActiveGym(gid string) core.Obj {
	g := s.Gym(gid)
	if g == nil || core.Bool(g, "disabled") {
		return nil
	}
	return g
}

func (s *Store) StaffOf(gid, uid, role string) core.Obj {
	for _, r := range core.Records(s.doc["staff"]) {
		if core.Str(r, "gymId") == gid && core.Str(r, "userId") == uid && core.Str(r, "role") == role && live(r) {
			return r
		}
	}
	return nil
}

func (s *Store) IsFreeTrainer(uid string) bool {
	for _, t := range core.Records(s.doc["trainers"]) {
		if core.Str(t, "userId") == uid && live(t) {
			return true
		}
	}
	return false
}

func (s *Store) Membership(gid, uid string) core.Obj {
	for _, m := range core.Records(s.doc["memberships"]) {
		if core.Str(m, "gymId") == gid && core.Str(m, "userId") == uid && live(m) {
			return m
		}
	}
	return nil
}

func (s *Store) Grant(gid string) core.Obj {
	for _, g := range core.Records(s.doc["grants"]) {
		if core.Str(g, "id") == gid {
			return g
		}
	}
	return nil
}

func (s *Store) endRow(g core.Obj, by string) {
	if core.Str(g, "status") == "ended" {
		return
	}
	g["status"] = "ended"
	g["endedAt"] = s.now()
	g["endedBy"] = by
	g["updated"] = s.now()
	for _, c := range core.Records(s.doc["consents"]) {
		if core.Str(c, "subjectId") == core.Str(g, "id") && !core.Truthy(c["revokedAt"]) {
			c["revokedAt"] = s.now()
		}
	}
}

func (s *Store) addConsent(rec core.Obj) core.Obj {
	s.push("consents", rec)
	return rec
}

// unpair: the gym lead row stays when its trainer row goes the private way: it is the member's
// membership, not the trainer's (design 3.5). It just stops following that trainer row.
func (s *Store) unpair(g core.Obj) {
	if pid := core.Str(g, "pairId"); pid != "" {
		if lead := s.Grant(pid); lead != nil && core.Str(lead, "pairId") == core.Str(g, "id") {
			delete(lead, "pairId")
		}
	}
	delete(g, "pairId")
}

// RolesOf is every role a profile holds right now.
func (s *Store) RolesOf(uid string) core.Obj {
	staff := core.Arr{}
	for _, r := range core.Records(s.doc["staff"]) {
		if core.Str(r, "userId") == uid && live(r) {
			staff = append(staff, core.Obj{"gymId": r["gymId"], "role": r["role"], "since": r["since"]})
		}
	}
	memberOf := core.Arr{}
	for _, m := range core.Records(s.doc["memberships"]) {
		if core.Str(m, "userId") == uid && live(m) {
			memberOf = append(memberOf, m["gymId"])
		}
	}
	return core.Obj{"freeTrainer": s.IsFreeTrainer(uid), "staff": staff, "memberOf": memberOf}
}

/* ---------- admin: gyms and roles ---------- */

func (s *Store) CreateGym(name, contact string) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		g := core.Obj{"id": newID("g_"), "name": name, "contact": contact, "created": s.now(), "disabled": false}
		s.push("gyms", g)
		return g, nil
	})
}

func (s *Store) UpdateGym(gid string, patch core.Obj) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		g := s.Gym(gid)
		if g == nil {
			return nil, orgErr(404, "no-gym", "no such gym")
		}
		if v, ok := patch["name"].(string); ok {
			g["name"] = v
		}
		if v, ok := patch["contact"].(string); ok {
			g["contact"] = v
		}
		if v, ok := patch["disabled"].(bool); ok {
			g["disabled"] = v
		}
		return g, nil
	})
}

// SetStaff adds or ends one role. Ending a trainer's role cuts their studio grants on the next
// request.
func (s *Store) SetStaff(gid, uid, role string, on bool, source string) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		if s.Gym(gid) == nil {
			return nil, orgErr(404, "no-gym", "no such gym")
		}
		cur := s.StaffOf(gid, uid, role)
		if on && cur == nil {
			row := core.Obj{"gymId": gid, "userId": uid, "role": role, "since": s.now(), "until": nil}
			if source != "" {
				row["source"] = source
			}
			s.push("staff", row)
		}
		if !on && cur != nil {
			cur["until"] = s.now()
		}
		return core.Obj{"gymId": gid, "userId": uid, "role": role, "on": on}, nil
	})
}

func (s *Store) SetFreeTrainer(uid string, on bool, source string) (bool, error) {
	return mutate(s, func() (bool, error) {
		var cur core.Obj
		for _, t := range core.Records(s.doc["trainers"]) {
			if core.Str(t, "userId") == uid && live(t) {
				cur = t
				break
			}
		}
		if on && cur == nil {
			row := core.Obj{"userId": uid, "since": s.now(), "until": nil}
			if source != "" {
				row["source"] = source
			}
			s.push("trainers", row)
		}
		if !on && cur != nil {
			cur["until"] = s.now()
		}
		return on, nil
	})
}

func (s *Store) GymCounts(gid string) core.Obj {
	leads, trainers, members := 0, 0, 0
	for _, r := range core.Records(s.doc["staff"]) {
		if core.Str(r, "gymId") != gid || !live(r) {
			continue
		}
		switch core.Str(r, "role") {
		case "lead":
			leads++
		case "trainer":
			trainers++
		}
	}
	for _, m := range core.Records(s.doc["memberships"]) {
		if core.Str(m, "gymId") == gid && live(m) {
			members++
		}
	}
	return core.Obj{"leads": float64(leads), "trainers": float64(trainers), "members": float64(members)}
}

/* ---------- trainer codes ---------- */

// CodeInput is createCode's argument: a studio code needs a trainer role in that gym, a free one
// free-trainer status (the caller checks that). MaxUses 0 means 1, Days 0 means 7.
type CodeInput struct {
	OwnerID string
	GymID   string
	MaxUses int
	Days    int
	Kind    string // "gym" or "trainer" (default)
}

// Code is createCode's answer: the typed-in form, shown once, and its stored row.
type Code struct {
	Code string
	Row  core.Obj
}

func (s *Store) CreateCode(in CodeInput) (Code, error) {
	return mutate(s, func() (Code, error) {
		kind, prefix := "trainer", "TR"
		if in.Kind == "gym" {
			kind, prefix = "gym", "GY"
		}
		text := MakeCode(prefix)
		maxUses := in.MaxUses
		if maxUses == 0 {
			maxUses = 1
		}
		maxUses = max(1, min(200, maxUses))
		days := in.Days
		if days == 0 {
			days = 7
		}
		days = max(1, min(30, days))
		now := s.now()
		row := core.Obj{
			"id": newID("k_"), "hash": codeHash(NormalizeCode(text)), "kind": kind,
			"ownerId": in.OwnerID, "gymId": nullable(in.GymID), "uses": float64(0),
			"maxUses": float64(maxUses), "expires": now + float64(days)*day,
			"created": now, "revokedAt": nil,
		}
		s.push("codes", row)
		// Spent, expired and revoked codes go after a month: nothing about them is worth keeping.
		kept := core.Arr{}
		for _, c := range core.Records(s.doc["codes"]) {
			if core.Str(c, "id") == core.Str(row, "id") || max(core.Num(c, "expires"), core.Num(c, "revokedAt")) > now-30*day {
				kept = append(kept, c)
			}
		}
		s.doc["codes"] = kept
		return Code{Code: text, Row: row}, nil
	})
}

// FindCode is the live code a typed one stands for, or nil. Never says why it is not good.
func (s *Store) FindCode(typed string) core.Obj {
	norm := NormalizeCode(typed)
	if norm == "" {
		return nil
	}
	h := codeHash(norm)
	for _, c := range core.Records(s.doc["codes"]) {
		if core.Str(c, "hash") != h {
			continue
		}
		if core.Truthy(c["revokedAt"]) || core.Num(c, "expires") <= s.now() || core.Num(c, "uses") >= core.Num(c, "maxUses") {
			return nil
		}
		return c
	}
	return nil
}

func (s *Store) RevokeCode(ownerID, codeID string) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		var c core.Obj
		for _, x := range core.Records(s.doc["codes"]) {
			if core.Str(x, "id") == codeID && core.Str(x, "ownerId") == ownerID {
				c = x
				break
			}
		}
		if c == nil {
			return nil, orgErr(404, "no-code", "no such code")
		}
		if !core.Truthy(c["revokedAt"]) {
			c["revokedAt"] = s.now()
		}
		return c, nil
	})
}

func (s *Store) CodesOf(ownerID string) core.Arr {
	out := core.Arr{}
	for _, c := range core.Records(s.doc["codes"]) {
		if core.Str(c, "ownerId") == ownerID && !core.Truthy(c["revokedAt"]) &&
			core.Num(c, "expires") > s.now() && core.Num(c, "uses") < core.Num(c, "maxUses") {
			out = append(out, c)
		}
	}
	return out
}

// JoinInput is joinGym's argument.
type JoinInput struct {
	MemberID   string
	Code       core.Obj
	LeadPicked core.Obj
	Lang       string
}

// JoinGym: the member used a gym's join code: a membership and, unless leads see names only, the
// lead row with what the member ticked. No trainer to confirm, so it counts at once.
func (s *Store) JoinGym(in JoinInput) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		code := in.Code
		gid := core.Str(code, "gymId")
		if core.Str(code, "kind") != "gym" || gid == "" {
			return nil, orgErr(400, "not-gym-code", "that is not a gym code")
		}
		if s.Membership(gid, in.MemberID) != nil {
			return nil, orgErr(409, "already-member", "you are in this gym already")
		}
		code["uses"] = core.Num(code, "uses") + 1
		s.push("memberships", core.Obj{"gymId": gid, "userId": in.MemberID, "since": s.now(), "until": nil})
		var lead core.Obj
		open := false
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "memberId") == in.MemberID && core.Str(g, "kind") == "lead" &&
				core.Str(g, "granteeId") == gid && core.Str(g, "status") != "ended" {
				open = true
				break
			}
		}
		if !open && s.lead != "none" {
			ls := scopes.LeadScopes(s.lead, nil, objOrNil(in.LeadPicked))
			leadID := newID("gr_")
			lead = core.Obj{"id": leadID, "memberId": in.MemberID, "kind": "lead", "granteeId": gid, "gymId": gid,
				"scopes": ls, "status": "active", "created": s.now(), "updated": s.now()}
			lead["consentId"] = s.addConsent(consent.ConsentRecord(consent.RecordInput{
				Kind: "lead", MemberID: in.MemberID, SubjectID: leadID, Scopes: ls, Lang: in.Lang, Now: s.now(),
			}))["id"]
			s.push("grants", lead)
		}
		return core.Obj{"gymId": gid, "lead": lead}, nil
	})
}

// TrainerLeft: a trainer stops working at a gym (removed, or left): their studio grants are paused
// at once (permissions sees the missing role) and each gets an offer to stay privately.
func (s *Store) TrainerLeft(gid, uid string) ([]core.Obj, error) {
	return mutate(s, func() ([]core.Obj, error) {
		out := make([]core.Obj, 0)
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == uid &&
				core.Str(g, "gymId") == gid && core.Str(g, "status") != "ended" {
				g["offerUntil"] = s.now() + OfferDays*day
				g["updated"] = s.now()
				out = append(out, g)
			}
		}
		return out, nil
	})
}

// TrainerBack: the trainer is back before anyone answered: the offers lapse, the grants simply work
// again.
func (s *Store) TrainerBack(gid, uid string) error {
	_, err := mutate(s, func() (bool, error) {
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "kind") == "trainer" && core.Str(g, "granteeId") == uid &&
				core.Str(g, "gymId") == gid && core.Truthy(g["offerUntil"]) {
				delete(g, "offerUntil")
			}
		}
		return true, nil
	})
	return err
}

// PrivateInput is stayPrivate's argument.
type PrivateInput struct {
	MemberID string
	GrantID  string
	Lang     string
}

// StayPrivate is "stay connected privately": a new grant without the gym (and so without the lead
// row), with the same scopes and a fresh consent record. The studio grant ends.
func (s *Store) StayPrivate(in PrivateInput) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		g := s.Grant(in.GrantID)
		if g == nil || core.Str(g, "memberId") != in.MemberID || core.Str(g, "kind") != "trainer" || core.Str(g, "gymId") == "" {
			return nil, orgErr(404, "no-grant", "no such connection")
		}
		grantee := core.Str(g, "granteeId")
		for _, x := range core.Records(s.doc["grants"]) {
			if core.Str(x, "memberId") == in.MemberID && core.Str(x, "kind") == "trainer" &&
				core.Str(x, "granteeId") == grantee && core.Str(x, "gymId") == "" && core.Str(x, "status") != "ended" {
				return nil, orgErr(409, "already-connected", "you are already connected to this trainer",
					core.Obj{"grantId": core.Str(x, "id")})
			}
		}
		sc := scopes.CleanScopes(g["scopes"])
		pid := newID("gr_")
		p := core.Obj{"id": pid, "memberId": in.MemberID, "kind": "trainer", "granteeId": grantee, "gymId": nil,
			"scopes": sc, "status": "active", "from": core.Str(g, "id"), "created": s.now(), "updated": s.now()}
		p["consentId"] = s.addConsent(consent.ConsentRecord(consent.RecordInput{
			Kind: "trainer", MemberID: in.MemberID, SubjectID: pid, Scopes: sc, Lang: in.Lang, Now: s.now(),
		}))["id"]
		s.push("grants", p)
		if core.Str(g, "status") != "ended" {
			s.endRow(g, "member")
		}
		s.unpair(g)
		return p, nil
	})
}

// ExpireOffers: offers nobody answered within OfferDays: the paused studio grant ends. A timer
// started by the server calls this; it returns the ended grants.
func (s *Store) ExpireOffers() ([]core.Obj, error) {
	now := s.now()
	due := make([]core.Obj, 0)
	for _, g := range core.Records(s.doc["grants"]) {
		if core.Truthy(g["offerUntil"]) && core.Num(g, "offerUntil") <= now && core.Str(g, "status") != "ended" {
			due = append(due, g)
		}
	}
	if len(due) == 0 {
		return due, nil
	}
	return mutate(s, func() ([]core.Obj, error) {
		for _, g := range due {
			s.endRow(g, "expired")
			s.unpair(g)
		}
		return due, nil
	})
}

/* ---------- member: connect, change, disconnect ---------- */

// ConnectInput is connect's argument.
type ConnectInput struct {
	MemberID   string
	Code       core.Obj
	Scopes     core.Obj
	LeadPicked core.Obj
	Lang       string
}

// Connect: the member said yes on the consent screen. A pending trainer grant (the trainer confirms
// it), and with a studio trainer the studio membership and the lead row.
func (s *Store) Connect(in ConnectInput) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		code := in.Code
		owner := core.Str(code, "ownerId")
		gid := core.Str(code, "gymId")
		if owner == in.MemberID {
			return nil, orgErr(400, "self", "that is your own code")
		}
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "memberId") == in.MemberID && core.Str(g, "kind") == "trainer" &&
				core.Str(g, "granteeId") == owner && core.Str(g, "gymId") == gid && core.Str(g, "status") != "ended" {
				return nil, orgErr(409, "already-connected", "you are already connected to this trainer",
					core.Obj{"grantId": core.Str(g, "id")})
			}
		}
		tScopes := scopes.CleanScopes(in.Scopes)
		if scopes.SharesNothing(tScopes) {
			return nil, orgErr(400, "nothing-shared", "share at least one category")
		}
		code["uses"] = core.Num(code, "uses") + 1
		tid := newID("gr_")
		t := core.Obj{"id": tid, "memberId": in.MemberID, "kind": "trainer", "granteeId": owner, "gymId": nullable(gid),
			"scopes": tScopes, "status": "pending", "created": s.now(), "updated": s.now()}
		t["consentId"] = s.addConsent(consent.ConsentRecord(consent.RecordInput{
			Kind: "trainer", MemberID: in.MemberID, SubjectID: tid, Scopes: tScopes, Lang: in.Lang, Now: s.now(),
		}))["id"]
		s.push("grants", t)
		var lead core.Obj
		if gid != "" {
			if s.Membership(gid, in.MemberID) == nil {
				s.push("memberships", core.Obj{"gymId": gid, "userId": in.MemberID, "since": s.now(), "until": nil})
			}
			if s.lead != "none" {
				ls := scopes.LeadScopes(s.lead, tScopes, objOrNil(in.LeadPicked))
				leadID := newID("gr_")
				lead = core.Obj{"id": leadID, "memberId": in.MemberID, "kind": "lead", "granteeId": gid, "gymId": gid,
					"scopes": ls, "status": "pending", "pairId": tid, "created": s.now(), "updated": s.now()}
				lead["consentId"] = s.addConsent(consent.ConsentRecord(consent.RecordInput{
					Kind: "trainer", MemberID: in.MemberID, SubjectID: leadID, Scopes: ls, Lang: in.Lang, Now: s.now(),
				}))["id"]
				t["pairId"] = leadID
				s.push("grants", lead)
			}
		}
		return core.Obj{"grant": t, "lead": lead}, nil
	})
}

// Answer: the trainer confirms or turns down a pending connection.
func (s *Store) Answer(trainerID, grantID string, yes bool) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		g := s.Grant(grantID)
		if g == nil || core.Str(g, "kind") != "trainer" || core.Str(g, "granteeId") != trainerID ||
			core.Str(g, "status") != "pending" {
			return nil, orgErr(404, "no-request", "no such request")
		}
		var pair core.Obj
		if pid := core.Str(g, "pairId"); pid != "" {
			pair = s.Grant(pid)
		}
		if yes {
			g["status"] = "active"
			g["updated"] = s.now()
			if pair != nil && core.Str(pair, "status") == "pending" {
				pair["status"] = "active"
				pair["updated"] = s.now()
			}
		} else {
			s.endRow(g, "trainer")
			if pair != nil {
				s.endRow(pair, "trainer")
			}
		}
		return g, nil
	})
}

// UpdateScopes: the member changes what one grant shares. A lead row follows the trainer row down,
// never up.
func (s *Store) UpdateScopes(memberID, grantID string, scopesIn core.Obj, lang string) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		g := s.Grant(grantID)
		if g == nil || core.Str(g, "memberId") != memberID || core.Str(g, "status") == "ended" {
			return nil, orgErr(404, "no-grant", "no such connection")
		}
		if core.Str(g, "kind") == "lead" && s.lead == "mirror" {
			return nil, orgErr(400, "lead-mirrors", "on this server the gym lead sees what your trainer sees")
		}
		var pair core.Obj
		if pid := core.Str(g, "pairId"); pid != "" {
			pair = s.Grant(pid)
		}
		if core.Str(g, "kind") == "trainer" {
			g["scopes"] = scopes.CleanScopes(scopesIn)
			if pair != nil && core.Str(pair, "status") != "ended" {
				var picked any
				if s.lead == "row" {
					picked = pair["scopes"]
				}
				pair["scopes"] = scopes.LeadScopes(s.lead, g["scopes"], picked)
			}
		} else {
			var fromTrainer any
			if pair != nil && core.Str(pair, "status") != "ended" {
				fromTrainer = pair["scopes"]
			}
			g["scopes"] = scopes.LeadScopes(s.lead, fromTrainer, objOrNil(scopesIn))
		}
		for _, x := range []core.Obj{g, pair} {
			if x == nil || core.Str(x, "status") == "ended" {
				continue
			}
			x["updated"] = s.now()
			for _, c := range core.Records(s.doc["consents"]) {
				if core.Str(c, "subjectId") == core.Str(x, "id") && !core.Truthy(c["revokedAt"]) {
					c["revokedAt"] = s.now()
				}
			}
			x["consentId"] = s.addConsent(consent.ConsentRecord(consent.RecordInput{
				Kind: "trainer", MemberID: memberID, SubjectID: core.Str(x, "id"), Scopes: core.Sub(x, "scopes"),
				Lang: lang, Now: s.now(),
			}))["id"]
		}
		return core.Obj{"grant": g, "pair": pair}, nil
	})
}

// EndGrant: either side ends a connection. The member's trainer grant takes its lead row with it.
func (s *Store) EndGrant(grantID, by string) (core.Obj, error) {
	return mutate(s, func() (core.Obj, error) {
		g := s.Grant(grantID)
		if g == nil || core.Str(g, "status") == "ended" {
			return nil, orgErr(404, "no-grant", "no such connection")
		}
		s.endRow(g, by)
		if core.Str(g, "kind") == "trainer" && core.Str(g, "pairId") != "" {
			if p := s.Grant(core.Str(g, "pairId")); p != nil {
				s.endRow(p, by)
			}
		}
		return g, nil
	})
}

func (s *Store) LeaveGym(memberID, gymID string) ([]core.Obj, error) {
	return mutate(s, func() ([]core.Obj, error) {
		m := s.Membership(gymID, memberID)
		if m == nil {
			return nil, orgErr(404, "not-member", "you are not in that gym")
		}
		m["until"] = s.now()
		ended := make([]core.Obj, 0)
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "memberId") == memberID && core.Str(g, "gymId") == gymID && core.Str(g, "status") != "ended" {
				s.endRow(g, "member")
				ended = append(ended, g)
			}
		}
		return ended, nil
	})
}

// MemberRecord is everything a member is part of, for the sharing page and the export.
func (s *Store) MemberRecord(uid string) core.Obj {
	memberships, grants, consents := core.Arr{}, core.Arr{}, core.Arr{}
	for _, m := range core.Records(s.doc["memberships"]) {
		if core.Str(m, "userId") == uid {
			memberships = append(memberships, m)
		}
	}
	for _, g := range core.Records(s.doc["grants"]) {
		if core.Str(g, "memberId") == uid {
			grants = append(grants, g)
		}
	}
	for _, c := range core.Records(s.doc["consents"]) {
		if core.Str(c, "memberId") == uid {
			consents = append(consents, c)
		}
	}
	return core.Obj{"memberships": memberships, "grants": grants, "consents": consents}
}

// RemoveUser: an account is deleted. As a member: every row about them goes (Art. 17). As a trainer
// or lead: their grants end and their roles stop; the members' logs are anonymized by the caller.
// Returns the members whose logs mention them.
//
// The server wires this next to the share log's anonymize; this package registers no remover of its
// own because the two must run as one step.
func (s *Store) RemoveUser(uid string) ([]string, error) {
	return mutate(s, func() ([]string, error) {
		touched := make([]string, 0)
		seen := map[string]bool{}
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "kind") != "trainer" || core.Str(g, "granteeId") != uid {
				continue
			}
			if m := core.Str(g, "memberId"); !seen[m] {
				seen[m] = true
				touched = append(touched, m)
			}
			s.endRow(g, "deleted")
		}
		keepGrants := core.Arr{}
		for _, g := range core.Records(s.doc["grants"]) {
			if core.Str(g, "memberId") != uid {
				keepGrants = append(keepGrants, g)
			}
		}
		s.doc["grants"] = keepGrants
		keepConsents := core.Arr{}
		for _, c := range core.Records(s.doc["consents"]) {
			if core.Str(c, "memberId") != uid {
				keepConsents = append(keepConsents, c)
			}
		}
		s.doc["consents"] = keepConsents
		keepMembers := core.Arr{}
		for _, m := range core.Records(s.doc["memberships"]) {
			if core.Str(m, "userId") != uid {
				keepMembers = append(keepMembers, m)
			}
		}
		s.doc["memberships"] = keepMembers
		keepStaff := core.Arr{}
		for _, r := range core.Records(s.doc["staff"]) {
			if core.Str(r, "userId") != uid {
				keepStaff = append(keepStaff, r)
			}
		}
		s.doc["staff"] = keepStaff
		keepTrainers := core.Arr{}
		for _, t := range core.Records(s.doc["trainers"]) {
			if core.Str(t, "userId") != uid {
				keepTrainers = append(keepTrainers, t)
			}
		}
		s.doc["trainers"] = keepTrainers
		keepCodes := core.Arr{}
		for _, c := range core.Records(s.doc["codes"]) {
			if core.Str(c, "ownerId") != uid {
				keepCodes = append(keepCodes, c)
			}
		}
		s.doc["codes"] = keepCodes
		out := make([]string, 0, len(touched))
		for _, m := range touched {
			if m != uid {
				out = append(out, m)
			}
		}
		return out, nil
	})
}

// SyncClaimRoles (OIDC applyRoles): brings the roles a sign-in's group claims grant in line, touching
// only rows that came from claims before (`source: 'oidc'`), so roles an admin gave by hand stay.
func (s *Store) SyncClaimRoles(uid string, roles core.Obj, source string) (core.Obj, error) {
	if source == "" {
		source = "oidc"
	}
	_, err := mutate(s, func() (bool, error) {
		type staffKey struct{ gym, role string }
		want := make([]staffKey, 0)
		seen := map[staffKey]bool{}
		for _, r := range core.Records(core.List(roles, "staff")) {
			gid := core.Str(r, "gymId")
			if s.Gym(gid) == nil {
				continue
			}
			k := staffKey{gid, core.Str(r, "role")}
			if !seen[k] {
				seen[k] = true
				want = append(want, k)
			}
		}
		now := s.now()
		for _, r := range core.Records(s.doc["staff"]) {
			if core.Str(r, "userId") != uid || !live(r) || core.Str(r, "source") != source {
				continue
			}
			if !seen[staffKey{core.Str(r, "gymId"), core.Str(r, "role")}] {
				r["until"] = now
			}
		}
		for _, k := range want {
			if s.StaffOf(k.gym, uid, k.role) == nil {
				s.push("staff", core.Obj{"gymId": k.gym, "userId": uid, "role": k.role,
					"since": now, "until": nil, "source": source})
			}
		}
		var free core.Obj
		for _, t := range core.Records(s.doc["trainers"]) {
			if core.Str(t, "userId") == uid && live(t) {
				free = t
				break
			}
		}
		if core.Bool(roles, "freeTrainer") && free == nil {
			s.push("trainers", core.Obj{"userId": uid, "since": now, "until": nil, "source": source})
		}
		if !core.Bool(roles, "freeTrainer") && free != nil && core.Str(free, "source") == source {
			free["until"] = now
		}
		for _, v := range core.List(roles, "memberOf") {
			gid := core.Text(v)
			if s.Gym(gid) != nil && s.Membership(gid, uid) == nil {
				s.push("memberships", core.Obj{"gymId": gid, "userId": uid, "since": now, "until": nil, "source": source})
			}
		}
		return true, nil
	})
	if err != nil {
		return nil, err
	}
	return s.RolesOf(uid), nil
}
