package oidc

// accounts.go is who a provider sign-in is, in openGym terms: pure functions over db and the
// verified claims, so every "may this person in, and as whom" rule has a unit test
// (accounts_test.go).
//
// An identity is (iss, sub), never an e-mail. A first sign-in either finds the profile linked to
// it, links to a profile by e-mail (only when the operator turned that on AND the provider says
// the address is verified), or makes a new profile, if the provider's groups let this person in.
// An unverified address that matches a profile is refused, not linked and not duplicated.

import (
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"app/core"
	"app/roleclaims"
)

// ClaimAt is a claim by name, or a dotted path for providers that nest them
// (Keycloak realm_access.roles).
func ClaimAt(claims core.Obj, path string) any {
	if v, has := claims[path]; has {
		return v
	}
	var v any = claims
	for _, k := range strings.Split(path, ".") {
		o, ok := v.(core.Obj)
		if !ok {
			return nil
		}
		next, has := o[k]
		if !has {
			return nil
		}
		v = next
	}
	return v
}

// GroupsOf is the groups claim as up to 500 short strings.
func GroupsOf(claims core.Obj, cfg Config) []string {
	v := ClaimAt(claims, cfg.GroupsClaim)
	var raw []string
	switch g := v.(type) {
	case core.Arr:
		for _, x := range g {
			if s, ok := x.(string); ok {
				raw = append(raw, s)
			}
		}
	case string:
		raw = strings.FieldsFunc(g, func(r rune) bool { return r == ',' || unicode.IsSpace(r) })
	}
	out := []string{}
	for _, g := range raw {
		if g == "" {
			continue
		}
		out = append(out, clip(g, 200))
		if len(out) == 500 {
			break
		}
	}
	return out
}

// Access is AccessOf's answer: the groups seen, the roles the role map gives them, and whether
// these claims may have an account here.
type Access struct {
	Groups  []string
	Roles   core.Obj
	Allowed bool
}

// AccessOf is whether these claims may have an account here, and the roles the role map gives
// them.
func AccessOf(claims core.Obj, cfg Config) Access {
	groups := GroupsOf(claims, cfg)
	groupsArr := make(core.Arr, len(groups))
	for i, g := range groups {
		groupsArr[i] = g
	}
	roles := roleclaims.RolesFromGroups(groupsArr, cfg.RoleRules)
	allowed := !Gated(cfg) || core.Bool(roles, "access")
	if !allowed {
		for _, g := range groups {
			for _, want := range cfg.AllowedGroups {
				if g == want {
					allowed = true
				}
			}
		}
	}
	return Access{Groups: groups, Roles: roles, Allowed: allowed}
}

// LinkedTo is the profile linked to this identity, or nil.
func LinkedTo(db core.Obj, iss, sub string) core.Obj {
	for _, u := range core.Records(db["users"]) {
		o := core.Sub(u, "oidc")
		if o != nil && core.Str(o, "iss") == iss && core.Str(o, "sub") == sub {
			return u
		}
	}
	return nil
}

// Decision is what to do with a sign-in:
//
//	{Kind: "existing", User}    the identity is linked already
//	{Kind: "link", User}        link it to this profile by its verified e-mail
//	{Kind: "create"}            a new profile
//	{Kind: "refuse", Code}      Code is "group", "link-needed", "invite" or "disabled"
type Decision struct {
	Kind string
	Code string
	User core.Obj
}

// DecideOptions is decide's `{ inviteOnly, normalizeEmail }`. NormalizeEmail folds an address the
// way db stores them (api/password.js); nil is the identity.
type DecideOptions struct {
	InviteOnly     bool
	NormalizeEmail func(string) string
}

// Decide is what to do with a sign-in.
func Decide(db core.Obj, claims core.Obj, cfg Config, opts DecideOptions) Decision {
	access := AccessOf(claims, cfg)
	known := LinkedTo(db, core.Str(claims, "iss"), core.Str(claims, "sub"))
	if known != nil {
		if core.Truthy(known["disabled"]) {
			return Decision{Kind: "refuse", Code: "disabled", User: known}
		}
		if !access.Allowed {
			return Decision{Kind: "refuse", Code: "group", User: known}
		}
		return Decision{Kind: "existing", User: known}
	}
	if !access.Allowed {
		return Decision{Kind: "refuse", Code: "group"}
	}
	email := ""
	if e, ok := claims["email"].(string); ok {
		if opts.NormalizeEmail != nil {
			email = opts.NormalizeEmail(e)
		} else {
			email = e
		}
	}
	var holder core.Obj
	if email != "" {
		for _, u := range core.Records(db["users"]) {
			if core.Str(u, "email") == email || core.Str(core.Sub(u, "oidc"), "email") == email {
				holder = u
				break
			}
		}
	}
	if holder != nil {
		// Only `true` counts: a string "true" or a missing claim is not a provider vouching for it.
		if cfg.LinkByEmail && claims["email_verified"] == true && !core.Truthy(holder["oidc"]) && !core.Truthy(holder["disabled"]) {
			return Decision{Kind: "link", User: holder}
		}
		return Decision{Kind: "refuse", Code: "link-needed"}
	}
	// With the groups deciding, being in the group is the invite. Without them, an invite-only
	// instance has no way to ask for a code mid-redirect, so a stranger is turned away.
	if opts.InviteOnly && !Gated(cfg) {
		return Decision{Kind: "refuse", Code: "invite"}
	}
	return Decision{Kind: "create"}
}

var nameJunk = regexp.MustCompile("[\x00-\x1f\x7f]")

// NameFor is a name for a new profile: what the provider calls them, made unique among names that
// sign in.
func NameFor(claims core.Obj, taken func(string) bool) string {
	pick := ""
	for _, k := range []string{"name", "preferred_username", "nickname"} {
		if v, ok := claims[k].(string); ok && strings.TrimSpace(v) != "" {
			pick = v
			break
		}
	}
	if pick == "" {
		if e, ok := claims["email"].(string); ok {
			pick = strings.Split(e, "@")[0]
		}
	}
	base := clip(strings.TrimSpace(nameJunk.ReplaceAllString(pick, "")), 36)
	if base == "" {
		base = "Lifter"
	}
	if !taken(base) {
		return base
	}
	for i := 2; i < 1000; i++ {
		if name := base + " " + strconv.Itoa(i); !taken(name) {
			return name
		}
	}
	tail := strconv.FormatInt(int64(core.NowMs()), 36)
	if len(tail) > 4 {
		tail = tail[len(tail)-4:]
	}
	return base + " " + tail
}
