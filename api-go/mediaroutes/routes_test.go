package mediaroutes

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"

	"app/core"
	"app/tests"
)

// app builds the media routes over a data directory holding three profiles, so a real session
// cookie can be minted the way a device's would be.
func app(t *testing.T, env map[string]string) (*laraveltest.Client, string, string, string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	db := `{"users":[
		{"id":"u1","name":"Ana","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u2","name":"Bo","created":"2026-01-01T00:00:00.000Z"},
		{"id":"uadm","name":"Admin","created":"2026-01-01T00:00:00.000Z","admin":true}],
		"creds":[],"subs":[],"invites":[]}`
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(db), 0o600); err != nil {
		t.Fatal(err)
	}
	full := map[string]string{"DATA_DIR": dir}
	for k, v := range env {
		full[k] = v
	}
	c := tests.NewWith(t, full, Routes)
	return c, core.MakeSession(core.UserByID("u1"), "c", 0),
		core.MakeSession(core.UserByID("u2"), "c", 0),
		core.MakeSession(core.UserByID("uadm"), "c", 0)
}

func as(c *laraveltest.Client, token string) *laraveltest.Client {
	return c.WithHeader("Cookie", core.CookieName()+"="+token)
}

// shaOf is the name a file is stored under.
func shaOf(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// jpeg is only the magic bytes and padding: media.SniffMedia never decodes.
func jpeg(n int) []byte {
	b := make([]byte, n)
	b[0], b[1], b[2] = 0xff, 0xd8, 0xff
	for i := 3; i < n; i++ {
		b[i] = 0x41
	}
	return b
}

func TestEveryMediaRouteWantsASession(t *testing.T) {
	c, _, _, _ := app(t, nil)
	hash := strings.Repeat("a", 64)
	c.PutBody("/api/media/"+hash, "image/jpeg", jpeg(100)).AssertStatus(401).
		AssertJSON(map[string]any{"error": "not signed in"})
	c.Get("/api/media/" + hash).AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
	c.PostBody("/api/media/missing", "application/json", []byte(`{"hashes":[]}`)).AssertStatus(401)
	c.PostBody("/api/media/sweep", "application/json", []byte(`{}`)).AssertStatus(401)
	if _, err := os.Stat(core.Path("uploads")); err == nil {
		t.Fatal("a refused upload created the uploads directory")
	}
}

func TestAnUploadIsServedBackWholeWithTheHeaders(t *testing.T) {
	c, u1, _, _ := app(t, nil)
	bytes := jpeg(5000)
	hash := shaOf(bytes)
	as(c, u1).PutBody("/api/media/"+hash, "image/jpeg", bytes).AssertStatus(201).
		AssertJSON(map[string]any{"ok": true, "hash": hash, "mime": "image/jpeg", "size": 5000.0, "existed": false})

	r := as(c, u1).Get("/api/media/" + hash)
	r.AssertStatus(200).
		AssertHeader("Content-Type", "image/jpeg").
		AssertHeader("Content-Length", "5000").
		AssertHeader("Cache-Control", "private, no-store").
		AssertHeader("X-Content-Type-Options", "nosniff").
		AssertHeader("Content-Security-Policy", "default-src 'none'; sandbox").
		AssertHeader("Cross-Origin-Resource-Policy", "same-origin").
		AssertHeader("Content-Disposition", `inline; filename="`+hash+`.jpg"`).
		AssertHeader("X-Robots-Tag", "noindex").
		AssertHeaderMissing("ETag").
		AssertHeaderMissing("Accept-Ranges")
	if r.Body != string(bytes) {
		t.Fatalf("the bytes came back changed: %d != %d", len(r.Body), len(bytes))
	}

	// Again: already there, counted once.
	again := as(c, u1).PutBody("/api/media/"+hash, "image/jpeg", bytes)
	again.AssertStatus(200).AssertJSON(map[string]any{"existed": true})
	as(c, u1).PostBody("/api/media/missing", "application/json", []byte(`{"hashes":["`+hash+`"]}`)).
		AssertStatus(200).
		AssertJSON(map[string]any{"missing": []any{}, "usage": map[string]any{"bytes": 5000.0, "count": 1.0, "quotaBytes": 200 * 1048576.0}})
}

func TestAnotherProfilesFileIsExactlyAsMissing(t *testing.T) {
	c, u1, u2, _ := app(t, nil)
	bytes := jpeg(600)
	hash := shaOf(bytes)
	as(c, u1).PutBody("/api/media/"+hash, "image/jpeg", bytes).AssertStatus(201)

	as(c, u2).Get("/api/media/" + hash).AssertStatus(404).
		AssertJSON(map[string]any{"error": "no such file", "code": "media-missing"})
	as(c, u2).PostBody("/api/media/missing", "application/json", []byte(`{"hashes":["`+hash+`"]}`)).
		AssertStatus(200).AssertJSON(map[string]any{"missing": []any{hash}})
	// A path that is not a hash is no media route at all, before a session is looked at.
	as(c, u1).Get("/api/media/" + strings.Repeat("A", 64)).AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
	c.Get("/api/media/" + strings.Repeat("A", 64)).AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
}

func TestRefusalsOfWhatTheFileIs(t *testing.T) {
	c, u1, _, _ := app(t, nil)
	html := []byte(`<!doctype html><html><script>alert(1)</script></html>`)
	r := as(c, u1).PutBody("/api/media/"+shaOf(html), "image/jpeg", html)
	r.AssertStatus(415).AssertJSON(map[string]any{"code": "media-type"})

	bytes := jpeg(300)
	as(c, u1).PutBody("/api/media/"+strings.Repeat("f", 64), "image/jpeg", bytes).
		AssertStatus(400).AssertJSON(map[string]any{"error": "the file does not match its name", "code": "hash-mismatch"})
}

func TestTheAccountHeaderMeantForAnotherProfileIsRefused(t *testing.T) {
	c, u1, u2, _ := app(t, nil)
	bytes := jpeg(2000)
	hash := shaOf(bytes)
	meant := as(c, u2).WithHeader(accountHeader, "u1")
	meant.PutBody("/api/media/"+hash, "image/jpeg", bytes).AssertStatus(409).
		AssertJSON(map[string]any{"error": "signed in as another account now", "code": "account-mismatch"})
	if _, err := os.Stat(core.Path("uploads", "u2")); err == nil {
		t.Fatal("an upload meant for another account landed in u2's folder")
	}
	meant.PostBody("/api/media/missing", "application/json", []byte(`{"hashes":["`+hash+`"]}`)).AssertStatus(409)
	// The right account, and an older app without the header, still upload.
	as(c, u2).WithHeader(accountHeader, "u2").PutBody("/api/media/"+hash, "image/jpeg", bytes).AssertStatus(201)
	as(c, u1).PutBody("/api/media/"+shaOf(jpeg(2100)), "image/jpeg", jpeg(2100)).AssertStatus(201)
}

func TestMissingRefusesWhatIsNotAListOfHashes(t *testing.T) {
	c, u1, _, _ := app(t, nil)
	for _, body := range []string{`{}`, `{"hashes":"x"}`, `{"hashes":["` + strings.Repeat("A", 64) + `"]}`, `{"hashes":[1]}`} {
		as(c, u1).PostBody("/api/media/missing", "application/json", []byte(body)).
			AssertStatus(400).AssertJSON(map[string]any{"code": "bad-request"})
	}
	many := `{"hashes":[` + strings.TrimSuffix(strings.Repeat(`"`+strings.Repeat("a", 64)+`",`, 1001), ",") + `]}`
	as(c, u1).PostBody("/api/media/missing", "application/json", []byte(many)).
		AssertStatus(400).AssertJSON(map[string]any{"code": "bad-request"})
}

func TestSweepRemovesWhatTheStateDoesNotName(t *testing.T) {
	c, u1, _, _ := app(t, nil)
	bytes := jpeg(1000)
	hash := shaOf(bytes)
	as(c, u1).PutBody("/api/media/"+hash, "image/jpeg", bytes).AssertStatus(201)
	if err := os.WriteFile(core.StateFile("u1"), []byte(`{}`), 0o600); err != nil {
		t.Fatal(err)
	}
	as(c, u1).PostBody("/api/media/sweep", "application/json", []byte(`{}`)).
		AssertStatus(200).
		AssertJSON(map[string]any{"removed": 1.0, "freedBytes": 1000.0})
	as(c, u1).Get("/api/media/" + hash).AssertStatus(404)
}

func TestTheUploadBudgetIsPerProfile(t *testing.T) {
	c, u1, u2, _ := app(t, map[string]string{"MEDIA_UPLOADS_PER_HOUR": "2"})
	as(c, u1).PutBody("/api/media/"+shaOf(jpeg(10)), "image/jpeg", jpeg(10)).AssertStatus(201)
	as(c, u1).PutBody("/api/media/"+shaOf(jpeg(11)), "image/jpeg", jpeg(11)).AssertStatus(201)
	r := as(c, u1).PutBody("/api/media/"+shaOf(jpeg(12)), "image/jpeg", jpeg(12))
	r.AssertStatus(429).AssertJSON(map[string]any{"error": "too many uploads, try again later", "code": "locked"})
	if r.Header.Get("Retry-After") == "" {
		t.Fatal("a 429 without Retry-After")
	}
	as(c, u2).PutBody("/api/media/"+shaOf(jpeg(13)), "image/jpeg", jpeg(13)).AssertStatus(201)
}

func TestMediaUploadsOffTakesEveryRouteAway(t *testing.T) {
	c, u1, _, _ := app(t, map[string]string{"MEDIA_UPLOADS": "0"})
	bytes := jpeg(100)
	hash := shaOf(bytes)
	as(c, u1).PutBody("/api/media/"+hash, "image/jpeg", bytes).AssertStatus(404)
	as(c, u1).Get("/api/media/" + hash).AssertStatus(404)
	as(c, u1).PostBody("/api/media/missing", "application/json", []byte(`{"hashes":[]}`)).AssertStatus(404)
	as(c, u1).PostBody("/api/media/sweep", "application/json", []byte(`{}`)).AssertStatus(404)
	if _, err := os.Stat(core.Path("uploads", "u1")); err == nil {
		t.Fatal("uploads were stored with MEDIA_UPLOADS=0")
	}
}
