/* The JS tests of coach/config.js, ported: config-migration.test.js and credential.test.js whole,
 * the config half of adapters.test.js, routes.test.js and chatgpt-plan.test.js. Cases that need
 * jobs.js, routes.js or the adapters are listed in the unit report instead. */

package coachconfig

import (
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"sort"
	"strings"
	"testing"

	"app/core"
)

// tempData is helpers.mjs's tempData(): a data directory holding the instance secret, and the
// module caches forgotten so the next Load reads it.
func tempData(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DATA_DIR", dir)
	t.Setenv("COACH_DISABLED", "")
	t.Setenv("COACH_CHATGPT_PLAN", "")
	Reset()
	t.Cleanup(Reset)
	return dir
}

func mustEncrypt(t *testing.T, obj core.Obj) string {
	t.Helper()
	blob, err := Encrypt(obj)
	if err != nil {
		t.Fatal(err)
	}
	return blob
}

// onDisk is config-migration.test.js's onDisk(): write coach.json, forget the cache, load it.
func onDisk(t *testing.T, obj core.Obj) core.Obj {
	t.Helper()
	raw, err := core.Marshal(obj)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir(), "coach.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	Reset()
	return Load()
}

func eq(t *testing.T, got, want any, why ...string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v, want %#v %s", got, want, strings.Join(why, " "))
	}
}

// nilObj is `=== null` for the accessors that return a decoded object.
func nilObj(t *testing.T, o core.Obj, why ...string) {
	t.Helper()
	if o != nil {
		t.Fatalf("got %#v, want nil %s", o, strings.Join(why, " "))
	}
}

func keys(o core.Obj) []string {
	out := make([]string, 0, len(o))
	for k := range o {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

/* ---------- config-migration.test.js ---------- */

func TestFlatFileIsLiftedOntoItsProvider(t *testing.T) {
	tempData(t)
	blob := mustEncrypt(t, core.Obj{"token": "tok"})
	auth := core.Obj{"type": "cli-token", "account": "me", "data": blob}
	c := onDisk(t, core.Obj{"enabled": true, "provider": "claude", "model": "claude-x",
		"boundUid": "alice", "auth": auth})

	eq(t, c["auth"], core.Obj{"claude": auth})
	eq(t, c["models"], core.Obj{"claude": "claude-x"})
	eq(t, c["boundUid"], core.Obj{"claude": "alice"})
	if _, ok := c["model"]; ok {
		t.Fatal("the flat field is gone")
	}
	eq(t, core.Str(AuthFor(c, ""), "type"), "cli-token")
	eq(t, ModelFor(c, ""), "claude-x")
	eq(t, BoundUidFor(c, ""), "alice")
	eq(t, CredentialFor("alice").Auth["token"], "tok")
}

func TestFlatFileOfARetiredProviderKeepsNothing(t *testing.T) {
	tempData(t)
	c := onDisk(t, core.Obj{"provider": "gemini-cli", "model": "x", "boundUid": "alice",
		"auth": core.Obj{"type": "apikey", "data": mustEncrypt(t, core.Obj{"token": "t"})}})
	eq(t, c["provider"], "fixture")
	eq(t, c["auth"], core.Obj{})
	eq(t, c["models"], core.Obj{})
	eq(t, c["boundUid"], core.Obj{})
}

func TestNewShapeLoadsAndHostileKeysAreDropped(t *testing.T) {
	tempData(t)
	c := onDisk(t, core.Obj{
		"provider": "openai",
		"auth": core.Obj{
			"openai":         core.Obj{"type": "apikey", "data": "x"},
			"not-a-provider": core.Obj{"data": "y"},
			"__proto__":      core.Obj{"data": "z"},
		},
		"models":          core.Obj{"openai": "gpt-a", "gemini": "g-b", "constructor": "c"},
		"providerOptions": core.Obj{"compatible": core.Obj{"baseUrl": "http://x"}},
		"boundUid":        "legacy-string-with-new-maps",
	})
	eq(t, keys(core.Sub(c, "auth")), []string{"openai"})
	eq(t, c["models"], core.Obj{"openai": "gpt-a", "gemini": "g-b"})
	eq(t, c["providerOptions"], core.Obj{"compatible": core.Obj{"baseUrl": "http://x"}})
	eq(t, c["boundUid"], core.Obj{"openai": "legacy-string-with-new-maps"})
	if _, ok := core.Sub(c, "auth")["__proto__"]; ok {
		t.Fatal("a __proto__ key became a provider")
	}
}

func TestSwitchingProviderKeepsEveryKey(t *testing.T) {
	tempData(t)
	onDisk(t, core.Obj{"enabled": true, "provider": "anthropic"})
	// A personal credential, so that there is a binding to keep per provider at all - an API
	// key never binds.
	SaveAuth("anthropic", core.Obj{"type": "cli-token", "data": mustEncrypt(t, core.Obj{"token": "a"})})
	SaveModel("anthropic", "claude-a")
	BindInstanceCredential("alice")
	eq(t, BoundUidFor(nil, ""), "alice")

	Save(core.Obj{"provider": "openai"})
	nilObj(t, AuthFor(nil, ""))
	eq(t, ModelFor(nil, ""), "gpt-5.6")
	eq(t, BoundUidFor(nil, ""), "")
	SaveAuth("openai", core.Obj{"type": "apikey", "data": mustEncrypt(t, core.Obj{"token": "o"})})

	Save(core.Obj{"provider": "anthropic"})
	eq(t, CredentialFor("alice").Auth["token"], "a")
	eq(t, ModelFor(nil, ""), "claude-a")
	eq(t, BoundUidFor(nil, ""), "alice")
	eq(t, core.Str(AuthFor(Load(), "openai"), "type"), "apikey")

	// Disconnecting one provider leaves the other alone, and clears only its own binding.
	SaveAuth("openai", nil)
	nilObj(t, AuthFor(Load(), "openai"))
	eq(t, CredentialFor("alice").OK, true)
}

func TestCompatibleEndpointWithNoKeyIsConnectedOnceItHasABaseURL(t *testing.T) {
	tempData(t)
	onDisk(t, core.Obj{"enabled": true, "provider": "compatible"})
	eq(t, IsConnected(), false) // no endpoint yet
	SaveOptions("compatible", core.Obj{"baseUrl": "http://ollama.lan:11434"})
	eq(t, IsConnected(), true)
	c := CredentialFor("anyone")
	eq(t, c.OK, true)
	nilObj(t, c.Auth)
	eq(t, PublicConfig()["provider"], "compatible")
	// ...and a key that was filed but cannot be read is still a failure, not "optional".
	SaveAuth("compatible", core.Obj{"type": "apikey", "data": "garbage"})
	eq(t, IsConnected(), false)
	eq(t, CredentialFor("anyone").OK, false)
}

func TestJobEnvCarriesOnlyTheActiveProvidersKey(t *testing.T) {
	tempData(t)
	onDisk(t, core.Obj{"enabled": true, "provider": "gemini"})
	SaveAuth("gemini", core.Obj{"type": "apikey", "data": mustEncrypt(t, core.Obj{"token": "g"})})
	SaveAuth("openai", core.Obj{"type": "apikey", "data": mustEncrypt(t, core.Obj{"token": "o"})})
	cred := CredentialFor("alice")
	env := JobEnv("/tmp/x", &cred)
	eq(t, env["GEMINI_API_KEY"], "g")
	if _, ok := env["OPENAI_API_KEY"]; ok {
		t.Fatal("another provider's key appeared")
	}
	got := make([]string, 0, len(env))
	for k := range env {
		got = append(got, k)
	}
	sort.Strings(got)
	eq(t, got, []string{"GEMINI_API_KEY", "HOME", "PATH", "TMPDIR"})
}

/* ---------- credential.test.js ---------- */

func connectInstance(t *testing.T, token string) {
	t.Helper()
	Reset()
	Save(core.Obj{
		"enabled": true, "provider": "claude", "authMode": "instance", "boundUid": core.Obj{},
		"auth": core.Obj{"claude": core.Obj{
			"type": "cli-token", "account": "owner@example.test",
			"data": mustEncrypt(t, core.Obj{"token": token}),
		}},
	})
}

func TestInstanceModeFirstProfileBinds(t *testing.T) {
	tempData(t)
	connectInstance(t, "tok-instance")
	first := CredentialFor("alice")
	eq(t, first.OK, true)
	eq(t, first.Auth["token"], "tok-instance")
	eq(t, BoundUidFor(nil, ""), "", "resolving alone must not bind - only spending does")

	BindInstanceCredential("alice")
	eq(t, BoundUidFor(nil, ""), "alice")
}

func TestInstanceModeAnAPIKeyBindsToNobody(t *testing.T) {
	tempData(t)
	Reset()
	Save(core.Obj{
		"enabled": true, "provider": "anthropic", "authMode": "instance", "boundUid": core.Obj{},
		"auth": core.Obj{"anthropic": core.Obj{
			"type": "apikey", "account": "", "data": mustEncrypt(t, core.Obj{"token": "sk-ant-shared"}),
		}},
	})
	BindInstanceCredential("alice")
	eq(t, BoundUidFor(nil, ""), "")
	eq(t, CredentialFor("bob").OK, true)
	eq(t, CredentialFor("bob").Auth["token"], "sk-ant-shared")
	eq(t, IsPersonalCredential("apikey"), false)
	eq(t, IsPersonalCredential("cli-token"), true)
}

func TestInstanceModeSecondProfileIsRefused(t *testing.T) {
	tempData(t)
	connectInstance(t, "tok-instance")
	BindInstanceCredential("alice")

	second := CredentialFor("bob")
	eq(t, second.OK, false)
	eq(t, second.Reason, "shared-account")
	eq(t, second.Message, SharedAccountRefusal)
	nilObj(t, second.Auth, "a refused profile is never handed the token")
}

func TestInstanceModeBoundProfileKeepsWorking(t *testing.T) {
	tempData(t)
	connectInstance(t, "tok-instance")
	BindInstanceCredential("alice")
	eq(t, CredentialFor("alice").OK, true)
}

func TestPerProfileModeEachProfileAnswersForItself(t *testing.T) {
	tempData(t)
	Reset()
	Save(core.Obj{"enabled": true, "provider": "claude", "authMode": "profile", "auth": nil, "boundUid": nil})

	eq(t, CredentialFor("alice").OK, false, "nobody is signed in yet")
	eq(t, CredentialFor("alice").Reason, "no-credential")

	if _, err := SaveProfileAuth("alice", core.Obj{"type": "cli-token", "account": "alice@example.test",
		"data": mustEncrypt(t, core.Obj{"token": "tok-alice"})}); err != nil {
		t.Fatal(err)
	}

	a := CredentialFor("alice")
	eq(t, a.OK, true)
	eq(t, a.Auth["token"], "tok-alice")
	eq(t, a.Account, "alice@example.test")

	// Bob signing in later must not reach Alice's token, and vice versa.
	eq(t, CredentialFor("bob").OK, false)
	if _, err := SaveProfileAuth("bob", core.Obj{"type": "cli-token", "account": "bob@example.test",
		"data": mustEncrypt(t, core.Obj{"token": "tok-bob"})}); err != nil {
		t.Fatal(err)
	}
	eq(t, CredentialFor("bob").Auth["token"], "tok-bob")
	eq(t, CredentialFor("alice").Auth["token"], "tok-alice")
}

func TestPerProfileModeNeverRefusesForSharing(t *testing.T) {
	tempData(t)
	Reset()
	Save(core.Obj{"enabled": true, "provider": "claude", "authMode": "profile", "boundUid": "alice"})
	if _, err := SaveProfileAuth("bob", core.Obj{"type": "cli-token",
		"data": mustEncrypt(t, core.Obj{"token": "tok-bob"})}); err != nil {
		t.Fatal(err)
	}
	eq(t, CredentialFor("bob").OK, true,
		"a stale boundUid from a previous instance-mode config must not leak in")
}

func TestProfileCredentialLivesInItsOwnFile(t *testing.T) {
	tempData(t)
	Reset()
	if _, err := SaveProfileAuth("alice", core.Obj{"type": "cli-token",
		"data": mustEncrypt(t, core.Obj{"token": "tok-alice"})}); err != nil {
		t.Fatal(err)
	}
	f, err := ProfileAuthFile("alice")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(f, "coach-auth-alice.json") {
		t.Fatalf("%s is not the profile's own file", f)
	}
	if strings.Contains(f, "state-") {
		t.Fatal("must not ride along in the state blob the client syncs")
	}
	st, err := os.Stat(f)
	if err != nil {
		t.Fatal(err)
	}
	// Windows does not carry POSIX permissions; the JS test fails on this line there too.
	if runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Fatalf("mode is %o, want 600", st.Mode().Perm())
	}
}

func TestProfileIDCannotEscapeTheDataDirectory(t *testing.T) {
	tempData(t)
	for _, uid := range []string{"../../etc/passwd", "a/b", ""} {
		if _, err := ProfileAuthFile(uid); err == nil {
			t.Fatalf("%q was a profile id", uid)
		}
	}
}

func TestClearingAProfileCredentialRemovesIt(t *testing.T) {
	tempData(t)
	Reset()
	if _, err := SaveProfileAuth("alice", core.Obj{"type": "cli-token",
		"data": mustEncrypt(t, core.Obj{"token": "t"})}); err != nil {
		t.Fatal(err)
	}
	ClearProfileAuth("alice")
	Save(core.Obj{"enabled": true, "provider": "claude", "authMode": "profile"})
	eq(t, CredentialFor("alice").OK, false)
}

func TestTheFixtureNeedsNoAccount(t *testing.T) {
	tempData(t)
	Reset()
	Save(core.Obj{"enabled": true, "provider": "fixture", "authMode": "instance",
		"auth": nil, "boundUid": "someone-else"})
	eq(t, CredentialFor("anybody").OK, true,
		"the fixture is how an instance is exercised without an AI account")
}

func TestAccountForNamesTheAccountWithoutTheToken(t *testing.T) {
	tempData(t)
	connectInstance(t, "secret-token-value")
	a := AccountFor("alice")
	eq(t, a["connected"], true)
	eq(t, a["account"], "owner@example.test")
	eq(t, a["mode"], "instance")
	raw, err := core.Marshal(a)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "secret-token-value") {
		t.Fatal("the token reached the admin card")
	}
}

func TestAccountForCarriesTheRefusal(t *testing.T) {
	tempData(t)
	connectInstance(t, "tok-instance")
	BindInstanceCredential("alice")
	b := AccountFor("bob")
	eq(t, b["connected"], false)
	eq(t, b["reason"], "shared-account")
	eq(t, b["message"], SharedAccountRefusal)
}

func TestJobEnvOnlyCarriesTheCredentialItWasHanded(t *testing.T) {
	tempData(t)
	connectInstance(t, "tok-for-env")
	resolved := CredentialFor("alice")
	env := JobEnv("/tmp/job", &resolved)
	eq(t, env["HOME"], "/tmp/job")
	eq(t, env["TMPDIR"], "/tmp/job")
	// Built from nothing: no RP_ID, no ADMIN_UIDS, no VAPID material, nothing this server holds.
	// The one permitted addition is the configured provider's own credential variable, read off
	// the row rather than hardcoded.
	expected := []string{}
	if v := ProviderMeta(Load()).OAuthEnv; v != "" {
		expected = append(expected, v)
	}
	extra := []string{}
	for k := range env {
		if k != "PATH" && k != "HOME" && k != "TMPDIR" {
			extra = append(extra, k)
		}
	}
	sort.Strings(extra)
	eq(t, extra, expected)
	if len(expected) > 0 {
		eq(t, env[expected[0]], "tok-for-env")
	}

	for _, v := range JobEnv("/tmp/job", &Credential{}) {
		if strings.Contains(v, "tok-for-env") {
			t.Fatal("a job with no credential was handed one")
		}
	}
}

/* ---------- adapters.test.js, the config half ---------- */

func TestProvidersTableIsComplete(t *testing.T) {
	tempData(t)
	rows := Providers()
	ids := ProviderIDs()
	eq(t, len(ids), len(rows))
	for _, id := range ids {
		if rows[id] == nil {
			t.Fatalf("ProviderIDs names %q with no row", id)
		}
	}
	// The fixture needs no credential and the Claude one names both it accepts.
	eq(t, rows["fixture"].APIKeyEnv, "")
	eq(t, rows["fixture"].OAuthEnv, "")
	eq(t, rows["claude"].OAuthEnv, "CLAUDE_CODE_OAUTH_TOKEN")
	eq(t, rows["claude"].APIKeyEnv, "ANTHROPIC_API_KEY")
	eq(t, rows["claude"].SetupToken, true)
	// The admin route refuses a blank base URL only for a provider that has no default one.
	if rows["anthropic"].DefaultBase == "" || rows["compatible"].DefaultBase != "" {
		t.Fatal("the default endpoint of each provider must survive the table")
	}

	for _, id := range []string{"anthropic", "openai", "gemini", "minimax", "openrouter", "compatible"} {
		if !rows[id].HTTP {
			t.Fatalf("%s is an HTTPS provider", id)
		}
		if rows[id].CredentialHomeEnv != "" {
			t.Fatalf("%s keeps no credential cache", id)
		}
	}
	// A provider this build does not know is not a provider.
	eq(t, ProviderMeta(core.Obj{"provider": "not-a-provider"}).Label, "Fixture (testing)")
}

func TestCodexCredentialCacheIsASiblingOfData(t *testing.T) {
	tempData(t)
	// The documented backup is `tar czf . data/`. A refresh token under ./data would ride along
	// in every archive an owner is told to make.
	home := CredentialHome()
	if home == "" {
		t.Fatal("a provider that writes a credential cache needs somewhere to write it")
	}
	inside := dataDir() + string(os.PathSeparator)
	if strings.HasPrefix(home, inside) {
		t.Fatalf("%s is inside ./data", home)
	}

	Save(core.Obj{"enabled": true, "provider": "codex"})
	eq(t, JobEnv("/tmp/job", &Credential{OK: true})["CODEX_HOME"], home)

	// A provider with no cache of its own is given no such variable at all.
	Save(core.Obj{"provider": "claude"})
	if _, ok := JobEnv("/tmp/job", &Credential{OK: true})["CODEX_HOME"]; ok {
		t.Fatal("claude kept a credential cache")
	}
}

/* ---------- chatgpt-plan.test.js, the config half ---------- */

func TestChatGPTProviderIsBehindItsSwitch(t *testing.T) {
	tempData(t)
	if Providers()["chatgpt"] != nil {
		t.Fatal("the ChatGPT plan provider exists with the switch off")
	}
	eq(t, IsPersonalCredential("oauth"), true, "it binds to the first profile, like the setup token")

	t.Setenv("COACH_CHATGPT_PLAN", "on")
	rows := Providers()
	p := rows["chatgpt"]
	if p == nil {
		t.Fatal("the provider exists with the switch on")
	}
	eq(t, p.Label, "ChatGPT plan (preview)")
	eq(t, p.Runtime, "HTTPS")
	eq(t, p.APIKeyEnv, "")
	eq(t, p.OAuthEnv, "CHATGPT_ACCESS_TOKEN")
	eq(t, p.SignIn, "chatgpt")
	eq(t, p.DefaultModel, "")
	eq(t, rows["fixture"] != nil, true, "and the rest of the table is unchanged")
}

/* ---------- routes.test.js, the config half ---------- */

func TestSaveOptionsMergesTheProvidersPatch(t *testing.T) {
	tempData(t)
	Save(core.Obj{"enabled": true, "provider": "compatible",
		"providerOptions": core.Obj{"compatible": core.Obj{"baseUrl": "http://llm.home.test/v1"}}})
	SaveOptions("compatible", core.Obj{"headers": core.Obj{"x-opencode-session": "sess-1"}})
	eq(t, OptionsFor(nil, ""), core.Obj{
		"baseUrl": "http://llm.home.test/v1",
		"headers": core.Obj{"x-opencode-session": "sess-1"},
	})
}

func TestCapsMergeWithTheDefaults(t *testing.T) {
	tempData(t)
	c := onDisk(t, core.Obj{"caps": core.Obj{"instanceDaily": 150.0}})
	eq(t, c["caps"], core.Obj{"perProfileDaily": 10.0, "instanceDaily": 150.0})
}

func TestPublicConfigNeedsEnabledAndConnected(t *testing.T) {
	tempData(t)
	Save(core.Obj{"enabled": true, "provider": "fixture"})
	if PublicConfig() == nil {
		t.Fatal("a connected fixture offers the Coach")
	}
	t.Setenv("COACH_DISABLED", "1")
	eq(t, IsEnabled(), false, "switched off by the environment")
	nilObj(t, PublicConfig())

	t.Setenv("COACH_DISABLED", "")
	Save(core.Obj{"provider": "anthropic"}) // no key filed
	eq(t, IsConnected(), false, "no provider connected")
	nilObj(t, PublicConfig())
}
