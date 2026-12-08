// Package core is what every openGym route shares: the environment, the data directory, db.json,
// the per-profile state files, the signed session, the origin check and the JSON wire helpers.
//
// It is a port of the top of api/server.js. Behaviour is kept byte for byte where a client can see
// it (status codes, error bodies, cookie names and formats, file layouts), because the web app, the
// phone apps, the watches and existing ./data directories all depend on it.
//
// Data is kept as decoded JSON (map[string]any, []any, float64, string, bool, nil), the way the
// Node API holds it: unknown fields survive a read and a write, and a port reads like its source.
package core

import (
	"os"
	"regexp"
	"strconv"
	"strings"
)

var (
	truthy = regexp.MustCompile(`(?i)^(1|true|yes|on)$`)
	falsy  = regexp.MustCompile(`(?i)^(0|false|no|off)$`)
)

// Env is a process environment variable, "" when unset.
func Env(name string) string { return os.Getenv(name) }

// EnvOn is true when the variable says yes (1, true, yes, on), as `/^(1|true|yes|on)$/i` does.
func EnvOn(name string) bool { return truthy.MatchString(os.Getenv(name)) }

// EnvNotOff is true unless the variable says no (0, false, no, off): the default-on flags.
func EnvNotOff(name string) bool { return !falsy.MatchString(os.Getenv(name)) }

// EnvOr is the variable, or def when it is unset or empty (JS `process.env.X || def`).
func EnvOr(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

// EnvNum is `+(process.env.X || def) || def`: a number, falling back to def when unset, empty,
// zero or not a number.
func EnvNum(name string, def float64) float64 {
	v := strings.TrimSpace(os.Getenv(name))
	if v == "" {
		return def
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil || n == 0 {
		return def
	}
	return n
}

// The settings server.js reads at its top. Read once at start (Register), like the Node module's
// constants. Feature packages read their own variables with Env*, as their Node modules do.
var (
	Port           string
	DataDir        string
	RPID           string
	Origin         string
	RPName         string
	AdminUIDs      []string
	InviteOnly     bool
	FirstUserAdmin bool
	AllowGuest     bool
	PasswordLogin  bool
	Trainers       bool
	TrainersLead   string
	AdminDataView  bool
	TrustProxy     bool
	SessionDays    float64
	Secure         bool   // ORIGIN is https
	SecureAttr     string // " Secure;" or "", as in the cookie strings
	SameSite       string // "Lax" or "Strict"
	APITokens      bool
	MCPOn          bool
	MaxBody        int64 = 5 * 1024 * 1024
)

func loadConfig() {
	Port = EnvOr("PORT", "3000")
	DataDir = EnvOr("DATA_DIR", "/data")
	RPID = EnvOr("RP_ID", "localhost")
	Origin = EnvOr("ORIGIN", "http://localhost:8080")
	RPName = EnvOr("RP_NAME", "openGym")
	AdminUIDs = nil
	for _, s := range strings.Split(Env("ADMIN_UIDS"), ",") {
		if s = strings.TrimSpace(s); s != "" {
			AdminUIDs = append(AdminUIDs, s)
		}
	}
	InviteOnly = EnvOn("INVITE_ONLY")
	FirstUserAdmin = EnvOn("FIRST_USER_ADMIN")
	AllowGuest = EnvNotOff("ALLOW_GUEST")
	PasswordLogin = EnvOn("PASSWORD_LOGIN")
	Trainers = EnvOn("TRAINERS")
	TrainersLead = EnvOr("TRAINERS_LEAD_ACCESS", "row")
	AdminDataView = EnvOn("ADMIN_DATA_VIEW")
	TrustProxy = EnvOn("TRUST_PROXY")
	SessionDays = EnvNum("SESSION_DAYS", 90)
	if SessionDays < 1 {
		SessionDays = 1
	}
	Secure = strings.HasPrefix(strings.ToLower(Origin), "https:")
	SecureAttr = ""
	if Secure {
		SecureAttr = " Secure;"
	}
	SameSite = "Lax"
	if strings.EqualFold(Env("SESSION_SAMESITE"), "strict") {
		SameSite = "Strict"
	}
	APITokens = EnvNotOff("API_TOKENS")
	MCPOn = EnvOn("MCP")
}
