package roleclaims

import (
	"testing"

	"app/core"
)

// The OIDC claims case of api/test/trainers-core.test.js (the org store half belongs elsewhere).
func TestParseRoleMapAndRolesFromGroups(t *testing.T) {
	rules := ParseRoleMap("access=opengym, admin=ops, trainer=pt, lead@g1=fb-leads, trainer@g1=fb-staff, member@g1=fb, lead=bad, member=bad, wizard@x=bad, junk")
	if len(rules) != 6 {
		t.Fatalf("got %d rules, want 6: %v", len(rules), rules)
	}

	r := RolesFromGroups(core.Arr{"fb-staff", "fb", "pt"}, rules)
	if !core.Bool(r, "access") || core.Bool(r, "admin") || !core.Bool(r, "freeTrainer") {
		t.Errorf("flags: %v", r)
	}
	staff := core.Records(r["staff"])
	if len(staff) != 1 || core.Str(staff[0], "gymId") != "g1" || core.Str(staff[0], "role") != "trainer" {
		t.Errorf("staff: %v", r["staff"])
	}
	memberOf := core.List(r, "memberOf")
	if len(memberOf) != 1 || memberOf[0] != "g1" {
		t.Errorf("memberOf: %v", memberOf)
	}
	if !core.Bool(RolesFromGroups("ops", rules), "admin") {
		t.Error("a single group string did not map")
	}
	if core.Bool(RolesFromGroups(core.Arr{}, rules), "access") {
		t.Error("no group still gave access")
	}
	// A studio role without a gym is dropped, as is a 41 character gym id.
	none := ParseRoleMap("access@x=g, trainer@01234567890123456789012345678901234567890=g")
	if len(none) != 0 {
		t.Errorf("want no rules, got %v", none)
	}
	// A group may appear in several pairs; the same staff row is only kept once.
	twice := ParseRoleMap("trainer@g1=x, lead@g1=x")
	both := RolesFromGroups(core.Arr{"x"}, twice)
	if n := len(core.Records(both["staff"])); n != 2 {
		t.Errorf("got %d staff rows, want 2", n)
	}
}
