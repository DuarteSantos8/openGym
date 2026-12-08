/* A provider's group claims mapped onto openGym roles, for OIDC sign-in (accounts.js asks
 * RolesFromGroups, routes.js applyRoles hands studio roles to org-store syncClaimRoles and
 * `admin` to db.users; `access` gates sign-up). Roles given by hand are never taken away by a
 * claim.
 *
 * OIDC_ROLE_MAP, comma separated `role=group` pairs; a studio role names its gym id:
 *   OIDC_ROLE_MAP="access=opengym, admin=opengym-admins, trainer=pt-freelance,
 *                  lead@g_x1=fitbox-leads, trainer@g_x1=fitbox-staff, member@g_x1=fitbox"
 * `access` is "may have an account at all" (create on first sign-in); `trainer` alone is a free
 * trainer. A group may appear in several pairs. */
package roleclaims

import (
	"regexp"
	"strings"

	"app/core"
)

var (
	rulePattern = regexp.MustCompile(`^\s*([a-z]+)(?:@([A-Za-z0-9_-]{1,40}))?\s*=\s*(\S.*?)\s*$`)
	roles       = map[string]bool{"access": true, "admin": true, "trainer": true, "lead": true, "member": true}
	gymRoles    = map[string]bool{"lead": true, "trainer": true, "member": true}
)

// Rule is one role=group mapping. GymID is "" when the rule names no gym.
type Rule struct {
	Role  string
	GymID string
	Group string
}

// ParseRoleMap reads OIDC_ROLE_MAP, dropping the pairs that name no role it knows (parseRoleMap).
func ParseRoleMap(spec string) []Rule {
	rules := make([]Rule, 0)
	for _, part := range strings.Split(spec, ",") {
		m := rulePattern.FindStringSubmatch(part)
		if m == nil {
			continue
		}
		role, gymID, group := m[1], m[2], m[3]
		if !roles[role] || (gymID != "" && !gymRoles[role]) || (gymID == "" && (role == "lead" || role == "member")) {
			continue
		}
		rules = append(rules, Rule{Role: role, GymID: gymID, Group: group})
	}
	return rules
}

// RolesFromGroups maps `groups` as the claim gave them (an array, or one string) onto roles.
func RolesFromGroups(groups any, rules []Rule) core.Obj {
	have := map[string]bool{}
	switch g := groups.(type) {
	case core.Arr:
		for _, x := range g {
			have[core.Text(x)] = true
		}
	case string:
		have[g] = true
	}
	out := core.Obj{"access": false, "admin": false, "freeTrainer": false, "staff": core.Arr{}, "memberOf": core.Arr{}}
	for _, r := range rules {
		if !have[r.Group] {
			continue
		}
		out["access"] = true
		if r.GymID == "" {
			if r.Role == "admin" {
				out["admin"] = true
			}
			if r.Role == "trainer" {
				out["freeTrainer"] = true
			}
		} else if r.Role == "member" {
			list := core.List(out, "memberOf")
			if !hasString(list, r.GymID) {
				out["memberOf"] = append(list, r.GymID)
			}
		} else if !hasStaff(core.List(out, "staff"), r.GymID, r.Role) {
			out["staff"] = append(core.List(out, "staff"), core.Obj{"gymId": r.GymID, "role": r.Role})
		}
	}
	return out
}

func hasString(list core.Arr, want string) bool {
	for _, v := range list {
		if s, _ := v.(string); s == want {
			return true
		}
	}
	return false
}

func hasStaff(list core.Arr, gymID, role string) bool {
	for _, v := range list {
		if s, ok := v.(core.Obj); ok && core.Str(s, "gymId") == gymID && core.Str(s, "role") == role {
			return true
		}
	}
	return false
}
