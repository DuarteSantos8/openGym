package oidc

// config.go is the OIDC sign-in settings, read from the environment (docs/SELF_HOSTING.md, "Sign
// in with your identity provider"). Without OIDC_ISSUER and OIDC_CLIENT_ID the feature is off and
// every /api/oidc route answers 404.

import (
	"net/url"
	"regexp"
	"strings"

	"app/roleclaims"
)

// AppReturns is where the app comes back and nowhere else (an exact match, no prefixes, no
// wildcards).
var AppReturns = []string{"opengym://oidc"}

// on is the env truthiness of config.js: 1, true, yes or on.
var onRe = regexp.MustCompile(`(?i)^(1|true|yes|on)$`)

func on(v string) bool { return onRe.MatchString(v) }

// list is a comma separated env value, trimmed, empties dropped.
func list(v string) []string {
	out := []string{}
	for _, s := range strings.Split(v, ",") {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// Config is oidcConfig's object.
type Config struct {
	Enabled       bool
	Problems      []string
	Issuer        string
	ClientId      string
	ClientSecret  string
	TokenAuth     string // "post" or "basic"
	Scopes        []string
	Label         string
	Only          bool
	GroupsClaim   string
	AllowedGroups []string
	RoleRules     []roleclaims.Rule
	LinkByEmail   bool
	Logout        bool
	RedirectUri   string
	AppBase       string
}

// ReadConfig is oidcConfig(env, { origin }); getenv is core.Env in the server.
func ReadConfig(getenv func(string) string, origin string) Config {
	issuer := strings.TrimSpace(getenv("OIDC_ISSUER"))
	clientId := strings.TrimSpace(getenv("OIDC_CLIENT_ID"))
	problems := []string{}
	if issuer == "" && clientId == "" {
		return Config{Enabled: false, Problems: problems}
	}
	if issuer == "" {
		problems = append(problems, "OIDC_CLIENT_ID is set but OIDC_ISSUER is not")
	}
	if clientId == "" {
		problems = append(problems, "OIDC_ISSUER is set but OIDC_CLIENT_ID is not")
	}
	if issuer != "" {
		u, err := url.Parse(issuer)
		// new URL() refuses a relative address: no scheme, or nothing after it.
		if err != nil || u.Scheme == "" || (u.Host == "" && u.Opaque == "") {
			problems = append(problems, "OIDC_ISSUER is not a URL")
		} else if scheme := strings.ToLower(u.Scheme); scheme != "http" && scheme != "https" {
			problems = append(problems, "OIDC_ISSUER must be http(s)")
		}
	}
	scopeText := getenv("OIDC_SCOPES")
	if scopeText == "" {
		scopeText = "openid profile email"
	}
	scopes := list(spaceRe.ReplaceAllString(scopeText, ","))
	hasOpenid := false
	for _, s := range scopes {
		if s == "openid" {
			hasOpenid = true
		}
	}
	if !hasOpenid {
		scopes = append([]string{"openid"}, scopes...)
	}
	redirectUri := strings.TrimSpace(getenv("OIDC_REDIRECT_URI"))
	if redirectUri == "" {
		redirectUri = strings.TrimRight(origin, "/") + "/api/oidc/callback"
	}
	if !strings.HasSuffix(redirectUri, "/api/oidc/callback") {
		problems = append(problems, "OIDC_REDIRECT_URI must end in /api/oidc/callback")
	}
	tokenAuth := "basic"
	if strings.EqualFold(getenv("OIDC_TOKEN_AUTH"), "post") {
		tokenAuth = "post"
	}
	label := clip(strings.TrimSpace(getenv("OIDC_LABEL")), 40)
	if label == "" {
		label = "SSO"
	}
	groupsClaim := strings.TrimSpace(getenv("OIDC_GROUPS_CLAIM"))
	if groupsClaim == "" {
		groupsClaim = "groups"
	}
	appBase := callbackRe.ReplaceAllString(redirectUri, "")
	if appBase == "" {
		appBase = origin
	}
	return Config{
		Enabled:       len(problems) == 0,
		Problems:      problems,
		Issuer:        strings.TrimRight(issuer, "/"),
		ClientId:      clientId,
		ClientSecret:  getenv("OIDC_CLIENT_SECRET"),
		TokenAuth:     tokenAuth,
		Scopes:        scopes,
		Label:         label,
		Only:          on(getenv("OIDC_ONLY")),
		GroupsClaim:   groupsClaim,
		AllowedGroups: list(getenv("OIDC_ALLOWED_GROUPS")),
		RoleRules:     roleclaims.ParseRoleMap(getenv("OIDC_ROLE_MAP")),
		LinkByEmail:   on(getenv("OIDC_EMAIL_LINKING")),
		Logout:        on(getenv("OIDC_LOGOUT")),
		RedirectUri:   redirectUri,
		// Where a finished sign-in lands: the app's own address, also on a subpath install.
		AppBase: appBase,
	}
}

var (
	spaceRe    = regexp.MustCompile(`\s+`)
	callbackRe = regexp.MustCompile(`/api/oidc/callback$`)
)

// clip cuts s to n characters, like the JS slice(0, n).
func clip(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// Gated is whether the provider's groups decide who may have an account at all.
func Gated(cfg Config) bool {
	for _, r := range cfg.RoleRules {
		if r.Role == "access" {
			return true
		}
	}
	return len(cfg.AllowedGroups) > 0
}
