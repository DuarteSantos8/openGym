/*
	The providers that speak plain HTTPS, described once for both runtimes.

The server's config.PROVIDERS spreads these rows in next to the runtime-backed providers
(Claude Agent SDK, Codex CLI); the phone reads them directly for its own picker. Keeping the
facts in one place is what stops the two ever offering different endpoints or defaults.

`defaultModel` is a starting point, not a pin. Every one of these providers lists its models
over the same API, and the UI offers that list — a name typed here goes stale, a list does
not. `compatible` has no default at all: an OpenAI-compatible endpoint is whatever the owner
pointed it at, so the model has to come from what that endpoint actually serves.

Ported from api/coach/core/providers.js.
*/
package coachhttp

import (
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// Provider is one row of HTTP_PROVIDERS. A field left at its zero value is the JS row's
// undefined/null: APIKeyEnv "" and APIKeyEnv absent both mean "no key from the environment".
type Provider struct {
	Label          string
	Runtime        string
	HTTP           bool
	APIKeyEnv      string
	OAuthEnv       string
	DefaultBase    string
	BaseURL        bool
	KeyOptional    bool
	DefaultModel   string
	KeyPlaceholder string
	KeyURL         string
	KeyPattern     *regexp.Regexp
	SignIn         string
	Web            bool

	// RE2 has no negative lookahead: openai's `/^sk-(?!ant-|or-)…$/` keeps its refusal here.
	keyExclude []string
}

// MatchesKey is the keyPattern.test(key) providerOfKey runs.
func (p *Provider) MatchesKey(key string) bool {
	if p.KeyPattern == nil || !p.KeyPattern.MatchString(key) {
		return false
	}
	for _, prefix := range p.keyExclude {
		if strings.HasPrefix(key, prefix) {
			return false
		}
	}
	return true
}

// HTTPProviders is HTTP_PROVIDERS.
var HTTPProviders = map[string]*Provider{
	"anthropic": {
		Label: "Anthropic API", Runtime: "HTTPS", HTTP: true,
		APIKeyEnv:      "ANTHROPIC_API_KEY",
		DefaultBase:    "https://api.anthropic.com",
		DefaultModel:   "claude-opus-5",
		KeyPlaceholder: "sk-ant-…",
		KeyURL:         "https://platform.claude.com/settings/keys",
		KeyPattern:     regexp.MustCompile(`^sk-ant-[A-Za-z0-9_-]{20,}$`),
		Web:            true,
	},
	"openai": {
		Label: "OpenAI API", Runtime: "HTTPS", HTTP: true,
		APIKeyEnv:      "OPENAI_API_KEY",
		DefaultBase:    "https://api.openai.com",
		DefaultModel:   "gpt-5.6",
		KeyPlaceholder: "sk-…",
		KeyURL:         "https://platform.openai.com/api-keys",
		KeyPattern:     regexp.MustCompile(`^sk-[A-Za-z0-9_-]{20,}$`),
		keyExclude:     []string{"sk-ant-", "sk-or-"},
		Web:            true,
	},
	"gemini": {
		Label: "Google Gemini", Runtime: "HTTPS", HTTP: true,
		APIKeyEnv:   "GEMINI_API_KEY",
		DefaultBase: "https://generativelanguage.googleapis.com",
		// Stable and on the free tier, which is where the Discord setup guide sends people. The
		// 2.5 names are refused for keys made after Google retired them (#758).
		DefaultModel:   "gemini-3.8-flash",
		KeyPlaceholder: "AIza… or AQ.…",
		KeyURL:         "https://aistudio.google.com/apikey",
		KeyPattern:     regexp.MustCompile(`^(?:AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_.-]{20,})$`),
		Web:            true,
	},
	"minimax": {
		Label: "MiniMax API", Runtime: "HTTPS", HTTP: true,
		APIKeyEnv:      "MINIMAX_API_KEY",
		DefaultBase:    "https://api.minimax.io/v1",
		DefaultModel:   "MiniMax-M3.1-Flash",
		KeyPlaceholder: "sk-…",
		KeyURL:         "https://platform.minimax.io/user-center/basic-information/interface-key",
	},
	// One sign-in for Claude, GPT, Gemini and the rest, through OpenRouter's own OAuth PKCE flow:
	// the person approves openGym on openrouter.ai and gets back an API key of their own, billed to
	// their OpenRouter credits (core/openrouter-oauth.js). A pasted key works the same.
	"openrouter": {
		Label: "OpenRouter", Runtime: "HTTPS", HTTP: true,
		APIKeyEnv:      "OPENROUTER_API_KEY",
		DefaultBase:    "https://openrouter.ai/api/v1",
		DefaultModel:   "openrouter/auto",
		KeyPlaceholder: "sk-or-…",
		KeyURL:         "https://openrouter.ai/settings/keys",
		KeyPattern:     regexp.MustCompile(`^sk-or-(?:v\d+-)?[A-Za-z0-9]{20,}$`),
		SignIn:         "pkce",
		Web:            true,
	},
	// Ollama, LM Studio, vLLM, OpenRouter, a corporate gateway: anything that serves the
	// Chat Completions shape. The base URL is the whole configuration; a key is optional
	// because a model on your own LAN usually has none.
	"compatible": {
		Label: "OpenAI-compatible endpoint", Runtime: "HTTPS", HTTP: true,
		APIKeyEnv:      "OPENAI_COMPAT_API_KEY",
		KeyOptional:    true,
		BaseURL:        true,
		KeyPlaceholder: "(optional)",
	},
}

// HTTPProviderIDs is HTTP_PROVIDER_IDS: insertion order, which providerOfKey relies on.
var HTTPProviderIDs = []string{"anthropic", "openai", "gemini", "minimax", "openrouter", "compatible"}

// ProviderOfKey is providerOfKey: the provider a pasted key belongs to, by its shape, or "".
// Only a hint for the setup screen: the Test button is what proves a key.
func ProviderOfKey(raw string) string {
	key := strings.TrimSpace(raw)
	if key == "" {
		return ""
	}
	for _, id := range HTTPProviderIDs {
		if HTTPProviders[id].MatchesKey(key) {
			return id
		}
	}
	return ""
}

var (
	freeName = regexp.MustCompile(`:free\b`)
	lowName  = regexp.MustCompile(`haiku|mini|nano|flash|lite|small|8b|7b|3b|\bm\d.*flash`)
	highName = regexp.MustCompile(`opus|fable|mythos|-pro\b|ultra|\bo\d-pro|gpt-\d+(?:\.\d+)?-pro`)
	midName  = regexp.MustCompile(`sonnet|gpt-|gemini|claude|deepseek|qwen|llama|mistral|minimax`)
)

// PriceTier is priceTier: what a model roughly costs, 'low', 'mid', 'high' or 'free', as a hint
// next to its name. An exact price where the listing carries one (OpenRouter: USD per token),
// else read off the name. "" when there is no telling.
func PriceTier(model string, price map[string]any) string {
	if price != nil {
		prompt, okPrompt := price["prompt"].(float64)
		completion, okCompletion := price["completion"].(float64)
		if okPrompt && okCompletion {
			perM := (prompt*3 + completion) / 4 * 1e6
			if perM == 0 {
				return "free"
			}
			if perM < 1 {
				return "low"
			}
			if perM < 6 {
				return "mid"
			}
			return "high"
		}
	}
	m := strings.ToLower(model)
	if m == "" {
		return ""
	}
	if freeName.MatchString(m) {
		return "free"
	}
	if lowName.MatchString(m) {
		return "low"
	}
	if highName.MatchString(m) {
		return "high"
	}
	if midName.MatchString(m) {
		return "mid"
	}
	return ""
}

// BaseURLFor is baseUrlFor: the base URL a provider will actually be called at: the configured
// override, else the default.
func BaseURLFor(id string, cfg map[string]any) string {
	meta := HTTPProviders[id]
	raw := ""
	if options, ok := cfg["providerOptions"].(map[string]any); ok {
		if own, ok := options[id].(map[string]any); ok {
			raw = strings.TrimSpace(textOrEmpty(own["baseUrl"]))
		}
	}
	if raw == "" && meta != nil {
		raw = meta.DefaultBase
	}
	return strings.TrimRight(raw, "/")
}

func textOrEmpty(v any) string {
	s, _ := v.(string)
	return s
}

// MaxHeaders and MaxHeaderValue cap a stored extra-header map: a mis-paste must not become a
// smuggling vector.
const (
	MaxHeaders     = 8
	MaxHeaderValue = 500
)

var headerName = regexp.MustCompile("^[!#$%&'*+\\-.^_`|~0-9a-zA-Z]+$")

var reservedHeaders = map[string]bool{
	"authorization": true, "proxy-authorization": true, "content-type": true, "content-length": true,
	"host": true, "connection": true, "transfer-encoding": true, "upgrade": true, "cookie": true,
	"set-cookie": true,
}

// IsReservedHeader is isReservedHeader.
func IsReservedHeader(name string) bool { return reservedHeaders[strings.ToLower(name)] }

// HeaderCheck is validateHeaders' { ok, value, error }.
type HeaderCheck struct {
	OK    bool
	Error string
	Value map[string]string
}

// ValidateHeaders is validateHeaders: at most MaxHeaders entries, token-shaped names, short
// values, and the names that would override auth framing or transport are refused outright.
func ValidateHeaders(raw any) HeaderCheck {
	ok := HeaderCheck{OK: true}
	switch v := raw.(type) {
	case nil:
		return ok
	case string:
		if v == "" {
			return ok
		}
		return HeaderCheck{Error: "headers must be an object of name to value"}
	case map[string]any:
		if len(v) > MaxHeaders {
			return HeaderCheck{Error: "at most " + strconv.Itoa(MaxHeaders) + " headers"}
		}
		out := map[string]string{}
		for name, value := range v {
			n := strings.ToLower(name)
			if !headerName.MatchString(name) || len(name) > 64 {
				return HeaderCheck{Error: "bad header name: " + name}
			}
			if IsReservedHeader(n) {
				return HeaderCheck{Error: "header is reserved: " + name}
			}
			s, isString := value.(string)
			if !isString || strings.TrimSpace(s) == "" {
				return HeaderCheck{Error: "header " + name + " needs a value"}
			}
			if len(s) > MaxHeaderValue {
				return HeaderCheck{Error: "header " + name + " is too long"}
			}
			out[n] = strings.TrimSpace(s)
		}
		if len(out) == 0 {
			return ok
		}
		return HeaderCheck{OK: true, Value: out}
	}
	return HeaderCheck{Error: "headers must be an object of name to value"}
}

// ExtraHeadersFor is extraHeadersFor: the configured map minus anything reserved (validated at
// write; this is the belt to that suspenders — a stored map from before a name was reserved must
// not override auth framing).
func ExtraHeadersFor(id string, cfg map[string]any) map[string]string {
	out := map[string]string{}
	options, ok := cfg["providerOptions"].(map[string]any)
	if !ok {
		return out
	}
	own, ok := options[id].(map[string]any)
	if !ok {
		return out
	}
	set, ok := own["headers"].(map[string]any)
	if !ok {
		return out
	}
	for k, v := range set {
		if s, isString := v.(string); isString && s != "" && !IsReservedHeader(k) {
			out[strings.ToLower(k)] = s
		}
	}
	return out
}

// BaseURLCheck is validateBaseUrl's { ok, value, error }.
type BaseURLCheck struct {
	OK    bool
	Error string
	Value string
}

var (
	azureHost  = regexp.MustCompile(`(?i)(^|\.)(openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$`)
	fullPath   = regexp.MustCompile(`(?i)/(chat/completions|responses|completions)/?$`)
	azureMount = regexp.MustCompile(`(?i)/openai/v1/?$`)
)

// ValidateBaseURL is validateBaseUrl: only http(s), only a parseable URL, and never credentials
// in it — a base URL is admin configuration, but "admin-configured" and "safe to log" are
// different properties, and the host is written into the job log.
func ValidateBaseURL(raw string) BaseURLCheck {
	s := strings.TrimSpace(raw)
	if s == "" {
		return BaseURLCheck{OK: true}
	}
	u, err := url.Parse(s)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return BaseURLCheck{Error: "not a valid URL"}
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return BaseURLCheck{Error: "only http:// and https:// endpoints are supported"}
	}
	if u.User != nil {
		_, hasPassword := u.User.Password()
		if u.User.Username() != "" || hasPassword {
			return BaseURLCheck{Error: "put the key in the credential field, not in the URL"}
		}
	}
	host := strings.ToLower(u.Hostname())
	// Azure OpenAI's portal hands out a full Responses or deployment URL with ?api-version=…;
	// the Coach speaks Chat Completions under Azure's versionless v1 path instead (#869).
	azure := azureHost.MatchString(host)
	isFullPath := fullPath.MatchString(u.Path)
	if azure && (u.RawQuery != "" || isFullPath || !azureMount.MatchString(u.Path)) {
		return BaseURLCheck{Error: "for Azure OpenAI use https://" + host + "/openai/v1 as the base URL and the deployment name as the model"}
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return BaseURLCheck{Error: "a base URL has no query string"}
	}
	if isFullPath {
		return BaseURLCheck{Error: "enter the base URL only, without /chat/completions or /responses at the end"}
	}
	return BaseURLCheck{OK: true, Value: strings.TrimRight(u.String(), "/")}
}

/*
 * Plain http:// from the phone (#913). The phone calls the Coach's endpoint itself, and a model on
 * the home network (llama.cpp, Ollama, LM Studio on 192.168.x.x) usually has no certificate a
 * phone would trust: Let's Encrypt cannot issue one for a bare IP. So http:// is allowed there,
 * and only there; anything on the internet stays https://, since the key and the training data
 * ride in the request.
 */
var (
	ipv4        = regexp.MustCompile(`^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$`)
	v6ULA       = regexp.MustCompile(`^f[cd][0-9a-f]{0,2}:`)
	v6Link      = regexp.MustCompile(`^fe[89ab][0-9a-f]?:`)
	v6Mapped    = regexp.MustCompile(`^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$`)
	singleLabel = regexp.MustCompile(`^[a-z0-9-]+$`)
	allDigits   = regexp.MustCompile(`^\d+$`)
)

func ipv4Bytes(h string) []int {
	if !ipv4.MatchString(h) {
		return nil
	}
	parts := strings.Split(h, ".")
	out := make([]int, 4)
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n > 255 {
			return nil
		}
		out[i] = n
	}
	return out
}

// IsPrivateHost is isPrivateHost: what both phone platforms let through in clear.
func IsPrivateHost(hostname string) bool {
	h := strings.ToLower(strings.Trim(hostname, "[]"))
	h = strings.TrimSuffix(h, ".")
	if h == "" {
		return false
	}
	if ip := ipv4Bytes(h); ip != nil {
		a, b := ip[0], ip[1]
		return a == 10 || a == 127 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) ||
			(a == 169 && b == 254) || (a == 100 && b >= 64 && b <= 127)
	}
	if strings.Contains(h, ":") {
		// IPv6: loopback, unique-local fc00::/7, link-local fe80::/10, and an IPv4 address mapped
		// into IPv6 (::ffff:192.168.1.2, which the URL parser writes as ::ffff:c0a8:102).
		if h == "::1" {
			return true
		}
		if v6ULA.MatchString(h) || v6Link.MatchString(h) {
			return true
		}
		if m := v6Mapped.FindStringSubmatch(h); m != nil {
			hi, _ := strconv.ParseInt(m[1], 16, 32)
			lo, _ := strconv.ParseInt(m[2], 16, 32)
			return IsPrivateHost(strconv.Itoa(int(hi>>8)) + "." + strconv.Itoa(int(hi&255)) + "." + strconv.Itoa(int(lo>>8)) + "." + strconv.Itoa(int(lo&255)))
		}
		return false
	}
	if h == "localhost" || strings.HasSuffix(h, ".localhost") || strings.HasSuffix(h, ".local") {
		return true
	}
	// A single label (`ollama`, `nas`) only resolves through the LAN's own DNS.
	return singleLabel.MatchString(h) && !allDigits.MatchString(h)
}

// PhoneMayCall is phoneMayCall: https:// anywhere, http:// only on the home network.
func PhoneMayCall(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return false
	}
	if u.Scheme == "https" {
		return true
	}
	return u.Scheme == "http" && IsPrivateHost(u.Hostname())
}
