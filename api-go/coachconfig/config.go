/* Coach instance configuration — the one place that knows whether this instance offers the
   AI Coach at all, which provider drives it, and whose account pays for a job.

   Instance settings live in ./data/coach.json rather than the environment, because the whole
   point of the admin-dashboard flow is that enabling the Coach never requires editing a file
   or restarting the stack. The one env knob is COACH_DISABLED, which force-disables the
   feature regardless of what is stored — a fleet operator's kill switch, not a configuration
   step.

   Credentials have two shapes, and the difference is the whole reason this file is careful:

     instance  — one account, stored here, encrypted. The convenient default for the
                 single-profile instance most people run.
     profile   — one account per profile, stored in its own coach-auth-<uid>.json. What a
                 multi-profile instance must use, because an instance-level credential means
                 somebody's personal subscription is being spent by people who are not the
                 subscriber.

   openGym does not interpret any provider's terms on a self-hoster's behalf. It just makes
   the shape that doesn't need the interpretation available, and refuses the shape that does:
   in instance mode a *personal* credential (a Claude Code setup token, an OAuth login) binds
   to the first profile that uses it, and any other profile is refused rather than warned. An
   API key is the other shape: metered, issued for exactly this kind of use, and shared by
   every profile on the instance under the daily caps.

   Ported from api/coach/config.js. Like the JS, this file holds two module caches (the parsed
   coach.json and the derived key); both are used holding core.Mu, so there is no mutex here.
*/

package coachconfig

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"golang.org/x/crypto/hkdf"

	"app/coachhttp"
	"app/coachrun"
	"app/core"
)

const (
	// SharedAccountRefusal is what a profile the instance credential is bound away from hears.
	SharedAccountRefusal = "This instance is configured with a single shared account. Ask your admin to enable per-profile sign-in."

	MaxMessageLenFloor     = 200
	MaxMessageLenCeiling   = 4000
	MaxOutputTokensFloor   = 1024
	MaxOutputTokensCeiling = 65536

	logMax  = 100
	keyInfo = "opengym-coach-v1"
)

// Provider is one row of PROVIDERS. A field left at its zero value is the JS row's
// undefined/null: APIKeyEnv "" and APIKeyEnv absent both mean "no key from the environment".
type Provider struct {
	Label             string
	Runtime           string
	HTTP              bool
	APIKeyEnv         string
	OAuthEnv          string
	SetupToken        bool
	CredentialHomeEnv string
	DeviceLogin       bool // no row sets it today; the admin card still reads it
	DefaultModel      string
	DefaultBase       string
	BaseURL           bool
	KeyOptional       bool
	KeyPlaceholder    string
	KeyURL            string
	SignIn            string
	Web               bool
}

// providerIDs is the row order of the JS object literal: the admin page lists its chips in it.
var providerIDs = []string{"fixture", "claude", "codex"}

// ProviderIDs is every provider this build can drive, in the order the admin page shows them.
func ProviderIDs() []string {
	ids := append([]string{}, providerIDs...)
	ids = append(ids, coachhttp.HTTPProviderIDs...)
	if coachrun.On() {
		ids = append(ids, "chatgpt")
	}
	return ids
}

// Providers is the PROVIDERS table. Built per call because COACH_CHATGPT_PLAN is read from the
// environment (the JS reads it once at import; tests here set it per test).
func Providers() map[string]*Provider {
	rows := map[string]*Provider{
		"fixture": {Label: "Fixture (testing)", Runtime: "Fixture"},
		// apiKeyEnv / oauthEnv name the variable jobEnv injects the credential as; the runtime
		// reads it from its environment and from nothing else.
		"claude": {
			Label: "Claude (Anthropic)", Runtime: "Claude Agent SDK",
			APIKeyEnv: "ANTHROPIC_API_KEY", OAuthEnv: "CLAUDE_CODE_OAUTH_TOKEN", SetupToken: true,
		},
		// Codex keeps a refreshable login cache in $CODEX_HOME rather than taking a token on the
		// environment, so it is the one provider that needs somewhere durable to write.
		"codex": {
			Label: "Codex (OpenAI)", Runtime: "Codex CLI",
			APIKeyEnv: "CODEX_API_KEY", CredentialHomeEnv: "CODEX_HOME",
		},
	}
	// The plain-HTTPS providers, described once in coach/core/providers.js so the phone's picker
	// and this table cannot disagree.
	for _, id := range coachhttp.HTTPProviderIDs {
		rows[id] = fromHTTP(coachhttp.HTTPProviders[id])
	}
	// A ChatGPT Plus or Pro plan through Sign in with ChatGPT, a preview behind
	// COACH_CHATGPT_PLAN=on. A personal credential like the setup token.
	if coachrun.On() {
		rows["chatgpt"] = &Provider{
			Label: "ChatGPT plan (preview)", Runtime: "HTTPS",
			OAuthEnv: "CHATGPT_ACCESS_TOKEN", SignIn: "chatgpt",
		}
	}
	return rows
}

// fromHTTP copies a coachhttp row into this table's shape.
func fromHTTP(p *coachhttp.Provider) *Provider {
	return &Provider{
		Label: p.Label, Runtime: p.Runtime, HTTP: p.HTTP,
		APIKeyEnv: p.APIKeyEnv, OAuthEnv: p.OAuthEnv,
		DefaultModel: p.DefaultModel, DefaultBase: p.DefaultBase, BaseURL: p.BaseURL,
		KeyOptional:    p.KeyOptional,
		KeyPlaceholder: p.KeyPlaceholder, KeyURL: p.KeyURL, SignIn: p.SignIn, Web: p.Web,
	}
}

// CredentialHome is where a provider runtime that manages its own credential cache may keep it:
// a sibling of ./data, never inside it, so the documented `tar czf … data/` backup cannot pick
// up a live refresh token.
func CredentialHome() string { return core.EnvOr("COACH_CREDENTIAL_DIR", "/coach-auth") }

// Disabled is COACH_DISABLED: a fleet operator's kill switch, read per call.
func Disabled() bool { return core.EnvOn("COACH_DISABLED") }

// defaults is DEFAULTS.
func defaults() core.Obj {
	return core.Obj{
		"enabled":         false,
		"provider":        "fixture",
		"authMode":        "instance",                                              // "instance" | "profile"
		"auth":            core.Obj{},                                              // instance mode: { [provider]: { type, account, data:<encrypted>, connectedAt } }
		"models":          core.Obj{},                                              // { [provider]: model id }
		"providerOptions": core.Obj{},                                              // { [provider]: { baseUrl } }
		"boundUid":        core.Obj{},                                              // instance mode: { [provider]: the profile its credential bound to }
		"caps":            core.Obj{"perProfileDaily": 10.0, "instanceDaily": 0.0}, // 0 = unlimited
		"daily":           nil,
		"community":       false,
		"web":             false,
		"maxMessageLen":   1000.0,
		"maxOutputTokens": float64(coachhttp.MaxOutputTokens),
		"log":             core.Arr{},
	}
}

// perProvider are the maps keyed by provider, cleaned against PROVIDERS on every load.
var perProvider = []string{"auth", "models", "providerOptions", "boundUid"}

func dataDir() string { return core.EnvOr("DATA_DIR", "/data") }

func file() string { return filepath.Join(dataDir(), "coach.json") }

/* ---------- at-rest encryption ---------- */

var keyCache []byte

// key is the AES key, derived from DATA_DIR/secret exactly as Node's hkdfSync does with SHA-256,
// an empty salt, the info string opengym-coach-v1 and 32 bytes. Read lazily: server.js creates
// the secret at boot, and this module may be read first.
func key() ([]byte, error) {
	if keyCache != nil {
		return keyCache, nil
	}
	raw, err := os.ReadFile(filepath.Join(dataDir(), "secret"))
	if err != nil {
		return nil, err
	}
	secret := strings.TrimSpace(string(raw))
	k := make([]byte, 32)
	// Node passes Buffer.alloc(0) as the salt: an empty HMAC key, which x/crypto/hkdf's own
	// empty default (32 zero bytes) hashes identically.
	if _, err := io.ReadFull(hkdf.New(sha256.New, []byte(secret), nil, []byte(keyInfo)), k); err != nil {
		return nil, err
	}
	keyCache = k
	return k, nil
}

// Encrypt is encrypt(): iv || auth tag || ciphertext, base64. It returns an error where the JS
// throws — a missing secret file must not be filed as an empty credential.
func Encrypt(obj any) (string, error) {
	k, err := key()
	if err != nil {
		return "", err
	}
	plain, err := core.Marshal(obj)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block) // 12-byte nonce, 16-byte tag
	if err != nil {
		return "", err
	}
	iv := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(iv); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nil, iv, plain, nil)
	split := len(sealed) - gcm.Overhead()
	out := make([]byte, 0, len(iv)+len(sealed))
	out = append(out, iv...)
	out = append(out, sealed[split:]...) // the tag
	out = append(out, sealed[:split]...) // the ciphertext
	return base64.StdEncoding.EncodeToString(out), nil
}

// Decrypt is decrypt(): the payload, or nil for a wrong key (a restored ./data without the
// secret) or a tampered file.
func Decrypt(blob string) core.Obj {
	k, err := key()
	if err != nil {
		return nil
	}
	buf, err := base64.StdEncoding.DecodeString(blob)
	if err != nil || len(buf) < 28 {
		return nil
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return nil
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil
	}
	sealed := make([]byte, 0, len(buf)-12)
	sealed = append(sealed, buf[28:]...)
	sealed = append(sealed, buf[12:28]...)
	plain, err := gcm.Open(nil, buf[:12], sealed, nil)
	if err != nil {
		return nil
	}
	var v any
	if core.Unmarshal(plain, &v) != nil {
		return nil
	}
	o, _ := v.(core.Obj)
	return o
}

/* ---------- load / save ---------- */

var cache core.Obj

// Load is load(): DEFAULTS over what is on disk, the v1.2.11 flat fields lifted onto their
// provider, and every per-provider map cleaned against PROVIDERS.
func Load() core.Obj {
	if cache != nil {
		return cache
	}
	stored := core.Obj{}
	if raw, err := os.ReadFile(file()); err == nil {
		var v any
		if core.Unmarshal(raw, &v) == nil {
			if o, ok := v.(core.Obj); ok {
				stored = o // absent or unreadable = feature off
			}
		}
	}
	base := defaults()
	cfg := core.Obj{}
	for k, v := range base {
		cfg[k] = v
	}
	for k, v := range stored {
		cfg[k] = v
	}
	caps := core.Obj{}
	for k, v := range core.Sub(base, "caps") {
		caps[k] = v
	}
	for k, v := range core.Sub(stored, "caps") {
		caps[k] = v
	}
	cfg["caps"] = caps

	// Until v1.2.11 this file held ONE credential, ONE model and ONE binding — for whichever
	// provider was selected at the time. Lift each onto that provider. One-way on purpose: a
	// downgrade will not read the maps back, which costs the owner one paste of the key.
	providers := Providers()
	legacy := ""
	if p, ok := stored["provider"].(string); ok && providers[p] != nil {
		legacy = p
	}
	if auth := core.Sub(stored, "auth"); auth != nil && core.Truthy(auth["data"]) {
		if legacy != "" {
			cfg["auth"] = core.Obj{legacy: auth}
		} else {
			cfg["auth"] = core.Obj{}
		}
	}
	if m, ok := stored["model"].(string); ok && m != "" {
		models := core.Obj{}
		if legacy != "" {
			models[legacy] = m
		}
		for k, v := range core.Sub(stored, "models") {
			models[k] = v
		}
		cfg["models"] = models
	}
	if b, ok := stored["boundUid"].(string); ok {
		if legacy != "" {
			cfg["boundUid"] = core.Obj{legacy: b}
		} else {
			cfg["boundUid"] = core.Obj{}
		}
	}
	delete(cfg, "model")
	// Every per-provider map holds only providers this build knows. That drops a retired
	// provider's leftovers and anything a hand-edited file might smuggle in as a key.
	for _, k := range perProvider {
		clean := core.Obj{}
		for p, v := range core.Sub(cfg, k) {
			if providers[p] != nil {
				clean[p] = v
			}
		}
		cfg[k] = clean
	}
	// A retired provider must not leave the admin page with no chip selected.
	if p, ok := cfg["provider"].(string); !ok || providers[p] == nil {
		cfg["provider"] = base["provider"]
	}
	if s, _ := cfg["authMode"].(string); s != "profile" {
		cfg["authMode"] = "instance"
	}
	cache = cfg
	return cache
}

// Save is save(patch): a shallow merge over the loaded config, written to coach.json mode 0600.
// The JS throws when the write fails, after the merged value is already the in-memory one; Go
// cannot throw in a handler, so the failure is logged and the caller keeps going.
func Save(patch core.Obj) core.Obj {
	next := core.Obj{}
	for k, v := range Load() {
		next[k] = v
	}
	for k, v := range patch {
		next[k] = v
	}
	cache = next
	// As the JS save() throws: a route answers 500 rather than reporting a credential it lost.
	raw, err := core.MarshalIndent(next)
	if err == nil {
		err = core.AtomicWrite(file(), raw, 0o600)
	}
	if err != nil {
		panic(err)
	}
	return next
}

// Reset is the test seam: forget the in-memory copy so the next Load re-reads from disk.
func Reset() {
	cache = nil
	keyCache = nil
}

/* ---------- what one provider owns ----------

   The only way the rest of the code reads the per-provider maps, so the shape stays here.
   As in the JS these take the config and the provider; an empty provider means the config's
   own active one (and a nil config means Load()), which is what the JS default arguments do. */

// ProviderMeta is providerMeta(cfg): the row of the config's provider, or the fixture's.
func ProviderMeta(cfg core.Obj) *Provider {
	if cfg == nil {
		cfg = Load()
	}
	rows := Providers()
	if p := rows[core.Str(cfg, "provider")]; p != nil {
		return p
	}
	return rows["fixture"]
}

func providerOf(cfg core.Obj, provider string) string {
	if provider == "" {
		provider = core.Str(cfg, "provider")
	}
	return provider
}

// AuthFor is authFor(cfg, provider).
func AuthFor(cfg core.Obj, provider string) core.Obj {
	if cfg == nil {
		cfg = Load()
	}
	return core.Sub(core.Sub(cfg, "auth"), providerOf(cfg, provider))
}

// ModelFor is modelFor(cfg, provider): the chosen model, else the provider's default, else "".
func ModelFor(cfg core.Obj, provider string) string {
	if cfg == nil {
		cfg = Load()
	}
	p := providerOf(cfg, provider)
	if m := core.Str(core.Sub(cfg, "models"), p); m != "" {
		return m
	}
	if meta := Providers()[p]; meta != nil {
		return meta.DefaultModel
	}
	return ""
}

// OptionsFor is optionsFor(cfg, provider).
func OptionsFor(cfg core.Obj, provider string) core.Obj {
	if cfg == nil {
		cfg = Load()
	}
	if o := core.Sub(core.Sub(cfg, "providerOptions"), providerOf(cfg, provider)); o != nil {
		return o
	}
	return core.Obj{}
}

// BoundUidFor is boundUidFor(cfg, provider): the profile the instance credential bound to, ""
// when it bound to nobody.
func BoundUidFor(cfg core.Obj, provider string) string {
	if cfg == nil {
		cfg = Load()
	}
	return core.Str(core.Sub(cfg, "boundUid"), providerOf(cfg, provider))
}

// boundRaw is the binding as stored: credentialFor compares it the way the JS's strict !== does.
func boundRaw(cfg core.Obj, provider string) any {
	return core.Sub(cfg, "boundUid")[provider]
}

// SaveAuth is saveAuth(provider, auth). A nil auth disconnects the provider, and the binding
// resets with the credential: a new account has not been spent by anyone yet.
func SaveAuth(provider string, auth core.Obj) core.Obj {
	cfg := Load()
	next := core.Obj{}
	for k, v := range core.Sub(cfg, "auth") {
		next[k] = v
	}
	if auth != nil {
		next[provider] = auth
	} else {
		delete(next, provider)
	}
	bound := core.Obj{}
	for k, v := range core.Sub(cfg, "boundUid") {
		bound[k] = v
	}
	delete(bound, provider)
	return Save(core.Obj{"auth": next, "boundUid": bound})
}

// SaveModel is saveModel(provider, model). An empty model clears it.
func SaveModel(provider, model string) core.Obj {
	next := core.Obj{}
	for k, v := range core.Sub(Load(), "models") {
		next[k] = v
	}
	if model != "" {
		next[provider] = model
	} else {
		delete(next, provider)
	}
	return Save(core.Obj{"models": next})
}

// SaveOptions is saveOptions(provider, patch).
func SaveOptions(provider string, patch core.Obj) core.Obj {
	all := core.Obj{}
	for k, v := range core.Sub(Load(), "providerOptions") {
		all[k] = v
	}
	merged := core.Obj{}
	for k, v := range core.Sub(all, provider) {
		merged[k] = v
	}
	for k, v := range patch {
		merged[k] = v
	}
	all[provider] = merged
	return Save(core.Obj{"providerOptions": all})
}

/* ---------- per-profile credentials ---------- */

/* Deliberately its own file rather than a field on state-<uid>.json. Profile state syncs across
   devices and travels in the user's JSON export; a credential that rides along in a backup is
   the same class of mistake as a token inside the directory the README tells you to archive. */

var (
	uidSafe         = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	ErrBadProfileID = errors.New("bad profile id")
)

// ProfileAuthFile is profileAuthFile(uid).
func ProfileAuthFile(uid string) (string, error) {
	if !uidSafe.MatchString(uid) {
		return "", ErrBadProfileID
	}
	return filepath.Join(dataDir(), "coach-auth-"+uid+".json"), nil
}

// LoadProfileAuth is loadProfileAuth(uid): the record, or nil.
func LoadProfileAuth(uid string) core.Obj {
	f, err := ProfileAuthFile(uid)
	if err != nil {
		return nil
	}
	raw, err := os.ReadFile(f)
	if err != nil {
		return nil
	}
	var v any
	if core.Unmarshal(raw, &v) != nil {
		return nil
	}
	o, _ := v.(core.Obj)
	return o
}

// SaveProfileAuth is saveProfileAuth(uid, auth).
func SaveProfileAuth(uid string, auth core.Obj) (core.Obj, error) {
	f, err := ProfileAuthFile(uid)
	if err != nil {
		return nil, err
	}
	raw, err := core.MarshalIndent(auth)
	if err != nil {
		return nil, err
	}
	if err := core.AtomicWrite(f, raw, 0o600); err != nil {
		return nil, err
	}
	return auth, nil
}

// ClearProfileAuth is clearProfileAuth(uid): true when a file was removed.
func ClearProfileAuth(uid string) bool {
	f, err := ProfileAuthFile(uid)
	if err != nil {
		return false
	}
	return os.Remove(f) == nil
}

func init() {
	// server.js removeAccount forgets a profile's Coach credential.
	core.OnRemoveUser(func(uid string) { ClearProfileAuth(uid) })
}

/* ---------- which credential pays for this job ---------- */

// CredentialFor's answer: never a reason to throw, and the decrypted payload only ever handed to
// JobEnv. Type, Account, Reason and Message are "" where the JS returns null.
type Credential struct {
	OK      bool
	Auth    core.Obj
	Type    string
	Account string
	Mode    string
	Reason  string
	Message string
}

// decryptData is `rec && rec.data ? decrypt(rec.data)`.
func decryptData(rec core.Obj) core.Obj {
	if !core.Truthy(rec["data"]) {
		return nil
	}
	return Decrypt(core.Text(rec["data"]))
}

// textOr is `v || null` where null is "".
func textOr(v any) string {
	if core.Truthy(v) {
		return core.Text(v)
	}
	return ""
}

// CredentialFor resolves the credential for one profile, or says why there isn't one.
// Refusals are terminal by design: no job is enqueued, rather than a job that runs on somebody
// else's subscription behind a dismissible warning.
func CredentialFor(uid string) Credential {
	cfg := Load()
	provider := core.Str(cfg, "provider")
	if provider == "fixture" {
		return Credential{OK: true, Mode: core.Str(cfg, "authMode")}
	}
	if core.Str(cfg, "authMode") == "profile" {
		rec := LoadProfileAuth(uid)
		auth := decryptData(rec)
		if auth == nil || !core.Truthy(auth["token"]) {
			return Credential{Reason: "no-credential", Mode: "profile"}
		}
		return Credential{OK: true, Auth: auth, Type: core.Str(rec, "type"),
			Account: textOr(rec["account"]), Mode: "profile"}
	}

	// instance mode
	if bound := boundRaw(cfg, provider); core.Truthy(bound) && bound != uid {
		return Credential{Reason: "shared-account", Message: SharedAccountRefusal, Mode: "instance"}
	}
	rec := AuthFor(cfg, provider)
	auth := decryptData(rec)
	if auth == nil || !core.Truthy(auth["token"]) {
		// An endpoint that takes no key (a model on the LAN) is connected without one. Only when
		// nothing was ever filed — a filed key that fails to decrypt is still a failure.
		if ProviderMeta(cfg).KeyOptional && rec == nil {
			return Credential{OK: true, Mode: "instance"}
		}
		return Credential{Reason: "no-credential", Mode: "instance"}
	}
	return Credential{OK: true, Auth: auth, Type: core.Str(rec, "type"),
		Account: textOr(rec["account"]), Mode: "instance"}
}

// IsPersonalCredential is isPersonalCredential: a Claude Code setup token or an OAuth login is
// somebody's subscription, not a metered key issued for software to call the provider with.
func IsPersonalCredential(typ string) bool { return typ == "cli-token" || typ == "oauth" }

// BindInstanceCredential: the first profile to actually spend the instance credential binds it —
// a personal credential only; an API key is shared by every profile on the instance.
func BindInstanceCredential(uid string) {
	cfg := Load()
	provider := core.Str(cfg, "provider")
	rec := AuthFor(cfg, provider)
	if core.Str(cfg, "authMode") == "instance" && !core.Truthy(boundRaw(cfg, provider)) &&
		provider != "fixture" && rec != nil && IsPersonalCredential(core.Str(rec, "type")) {
		bound := core.Obj{}
		for k, v := range core.Sub(cfg, "boundUid") {
			bound[k] = v
		}
		bound[provider] = uid
		Save(core.Obj{"boundUid": bound})
	}
}

// AccountFor is accountFor(uid): whose account a profile is about to spend, rendered in the UI,
// never a secret.
func AccountFor(uid string) core.Obj {
	cfg := Load()
	c := CredentialFor(uid)
	out := core.Obj{
		"mode":          cfg["authMode"],
		"provider":      cfg["provider"],
		"providerLabel": ProviderMeta(cfg).Label,
		"account":       nil,
		"connected":     c.OK,
		"reason":        nil,
		"message":       nil,
	}
	if c.OK {
		if c.Account != "" {
			out["account"] = c.Account
		}
		return out
	}
	if c.Reason != "" {
		out["reason"] = c.Reason
	}
	if c.Message != "" {
		out["message"] = c.Message
	}
	return out
}

/* ---------- derived state ---------- */

// IsEnabled is whether the feature is switched on at all (before asking whether it can reach a
// model).
func IsEnabled() bool {
	if Disabled() {
		return false
	}
	cfg := Load()
	return core.Truthy(cfg["enabled"]) && Providers()[core.Str(cfg, "provider")] != nil
}

// IsConnected is whether this instance can reach a model for anybody. Per-profile mode is
// connected once it is chosen: whether a given profile has signed in is that profile's question,
// answered by CredentialFor.
func IsConnected() bool {
	cfg := Load()
	if !IsEnabled() {
		return false
	}
	provider := core.Str(cfg, "provider")
	if provider == "fixture" {
		return true
	}
	if core.Str(cfg, "authMode") == "profile" {
		return true
	}
	rec := AuthFor(cfg, provider)
	if rec == nil {
		return ProviderMeta(cfg).KeyOptional && coachhttp.BaseURLFor(provider, cfg) != ""
	}
	return Decrypt(core.Text(rec["data"])) != nil
}

// PublicConfig is what /api/config tells every client. nil ⇒ no Coach UI exists anywhere.
func PublicConfig() core.Obj {
	if !IsEnabled() || !IsConnected() {
		return nil
	}
	cfg := Load()
	meta := ProviderMeta(cfg)
	out := core.Obj{
		"enabled":       true,
		"provider":      cfg["provider"],
		"providerLabel": meta.Label,
		"authMode":      cfg["authMode"],
		"community":     core.Truthy(cfg["community"]),
		"web":           core.Truthy(cfg["web"]) && meta.Web,
	}
	if s, ok := cfg["routinesUrl"].(string); ok {
		out["routinesUrl"] = s
	}
	return out
}

// JobEnv is the environment a job's provider process gets. Deliberately built from nothing rather
// than filtered from the process environment: the child must not inherit RP_ID, ADMIN_UIDS, VAPID
// material or anything else this server happens to hold. The credential is passed in already
// resolved, so this function never decides whose account is being spent.
func JobEnv(jobDir string, resolved *Credential) map[string]string {
	cfg := Load()
	meta := ProviderMeta(cfg)
	env := map[string]string{
		"PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
		"HOME": jobDir, "TMPDIR": jobDir,
	}
	if resolved != nil && resolved.Auth != nil && core.Truthy(resolved.Auth["token"]) {
		name := ""
		switch resolved.Type {
		case "cli-token", "oauth":
			name = meta.OAuthEnv
		case "apikey":
			name = meta.APIKeyEnv
		}
		if name != "" {
			env[name] = core.Text(resolved.Auth["token"])
		}
	}
	// A provider whose runtime keeps its own credential cache needs a home that survives the job,
	// because HOME is a temp dir that dies with it.
	if meta.CredentialHomeEnv != "" {
		env[meta.CredentialHomeEnv] = CredentialHome()
	}
	return env
}

/* ---------- instance-level job log (counts and outcomes only, never contents) ---------- */

// LogJob is logJob(entry): the last hundred entries are kept.
func LogJob(entry core.Obj) {
	log := append(core.Arr{}, core.List(Load(), "log")...)
	log = append(log, entry)
	if len(log) > logMax {
		log = log[len(log)-logMax:]
	}
	Save(core.Obj{"log": log})
}

// LastError is the newest failed job, or nil.
func LastError() core.Obj { return lastWhere("failed") }

// LastSuccess is the newest ready or unchanged job, or nil.
func LastSuccess() core.Obj { return lastWhere("ready", "nochange") }

func lastWhere(outcomes ...string) core.Obj {
	log := core.List(Load(), "log")
	for i := len(log) - 1; i >= 0; i-- {
		rec, ok := log[i].(core.Obj)
		if !ok {
			continue
		}
		for _, want := range outcomes {
			if core.Str(rec, "outcome") == want {
				return rec
			}
		}
	}
	return nil
}
