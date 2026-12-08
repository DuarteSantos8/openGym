package library_test

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/routing"
	"go.laravel.com/webtest"

	"app/consent"
	"app/core"
	"app/library"
	"app/services"
	"app/tests"
)

const testOrigin = "http://localhost:8080"

// shared is one server with five profiles and, when asked, files already in their uploads.
type shared struct {
	c   *laraveltest.Client
	dir string
}

func routes(route *routing.Router) {
	// server.js hands libraryRoutes the instance's one of each; the feature test wires the same.
	library.Wire(services.Perms, services.Budgets, services.ShareLog)
	library.Routes(route)
}

func app(t *testing.T, env map[string]string) *shared {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "secret"), []byte(strings.Repeat("a", 64)), 0o600); err != nil {
		t.Fatal(err)
	}
	db := `{"users":[
		{"id":"u1","name":"Ana","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u2","name":"Bo","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u3","name":"Caio","created":"2026-01-01T00:00:00.000Z"},
		{"id":"u4","name":"Dora","created":"2026-01-01T00:00:00.000Z"},
		{"id":"uadm","name":"Admin","created":"2026-01-01T00:00:00.000Z","admin":true}],
		"creds":[],"subs":[],"invites":[]}`
	if err := os.WriteFile(filepath.Join(dir, "db.json"), []byte(db), 0o600); err != nil {
		t.Fatal(err)
	}
	full := map[string]string{"DATA_DIR": dir, "LIBRARY": "on"}
	for k, v := range env {
		full[k] = v
	}
	c := tests.NewWith(t, full, routes)
	return &shared{c: c, dir: dir}
}

func (h *shared) as(uid string) *laraveltest.Client {
	return h.c.WithHeader("Cookie", core.CookieName()+"="+core.MakeSession(core.UserByID(uid), "c", 0))
}

// jsonOf is the response body, for the assertions that read a field.
func jsonOf(t *testing.T, res *webtest.Response) map[string]any {
	t.Helper()
	return res.JSON[map[string]any]()
}

// hashOf is the name a file is stored under.
func hashOf(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// cleanJPEG is a JFIF header and a scan: no APP1/APP13/COM, which is what the device's re-encode
// writes and what the metadata check accepts.
func cleanJPEG(n int) []byte {
	b := []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10}
	b = append(b, []byte("JFIF\x00")...)
	b = append(b, make([]byte, 9)...)
	b = append(b, 0xff, 0xda, 0x00, 0x08)
	for i := 0; i < n; i++ {
		b = append(b, byte('A'+i%26))
	}
	return append(b, 0xff, 0xd9)
}

// upload writes a file straight into a profile's folder, the state uploads are indexed from.
func (h *shared) upload(t *testing.T, uid, ext string, b []byte) string {
	t.Helper()
	dir := filepath.Join(h.dir, "uploads", uid)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	hash := hashOf(b)
	if err := os.WriteFile(filepath.Join(dir, hash+"."+ext), b, 0o600); err != nil {
		t.Fatal(err)
	}
	return hash
}

// consent is the tick a client sends: the current text's version and hash, own true.
func tick() core.Obj {
	c := consent.CurrentConsent("library")
	return core.Obj{"v": c["v"], "hash": c["hash"], "own": true}
}

// share is POST /api/shared with a current consent, as the app sends it.
func (h *shared) share(uid string, body core.Obj) *webtest.Response {
	body["consent"] = tick()
	if _, ok := body["lang"]; !ok {
		body["lang"] = "en"
	}
	return h.as(uid).PostJSON("/api/shared", body)
}

func imageRef(hash string, size int) core.Obj {
	return core.Obj{"kind": "image", "hash": hash, "mime": "image/jpeg", "size": float64(size), "width": 256, "height": 256}
}

func exerciseBody(hash string, size int, name string) core.Obj {
	return core.Obj{"type": "exercise", "title": name,
		"payload": core.Obj{"ex": core.Obj{"n": name}, "media": imageRef(hash, size)}}
}

func TestTheLibraryOffByDefaultAnswersSharingOff(t *testing.T) {
	h := app(t, map[string]string{"LIBRARY": ""})
	id := "s_aaaaaaaaaaaaaaaa"
	h.as("u1").Get("/api/shared").AssertStatus(404).
		AssertJSON(map[string]any{"error": "the community library is off on this server", "code": "sharing-off"})
	h.as("u1").Get("/api/shared/" + id).AssertStatus(404).
		AssertJSON(map[string]any{"code": "sharing-off"})
	h.as("u1").PostJSON("/api/shared", core.Obj{"type": "tip"}).AssertStatus(404).
		AssertJSON(map[string]any{"code": "sharing-off"})
	h.as("uadm").Get("/api/admin/shared").AssertStatus(404).
		AssertJSON(map[string]any{"code": "sharing-off"})
	if _, err := os.Stat(core.Path("shared")); err == nil {
		t.Fatal("a server with the library off created shared/")
	}
}

func TestEverySharedRouteWantsASession(t *testing.T) {
	h := app(t, nil)
	for _, tc := range []struct {
		method, path string
	}{
		{"GET", "/api/shared"},
		{"POST", "/api/shared"},
		{"GET", "/api/shared/s_aaaaaaaaaaaaaaaa"},
		{"PATCH", "/api/shared/s_aaaaaaaaaaaaaaaa"},
		{"DELETE", "/api/shared/s_aaaaaaaaaaaaaaaa"},
		{"POST", "/api/shared/s_aaaaaaaaaaaaaaaa/import"},
		{"POST", "/api/shared/s_aaaaaaaaaaaaaaaa/report"},
		{"GET", "/api/shared/media/" + strings.Repeat("a", 64)},
		{"GET", "/api/admin/shared"},
		{"POST", "/api/admin/shared/s_aaaaaaaaaaaaaaaa"},
		{"POST", "/api/admin/users/u2/sharing"},
	} {
		var res *webtest.Response
		switch tc.method {
		case "GET":
			res = h.c.Get(tc.path)
		case "POST":
			res = h.c.PostJSON(tc.path, core.Obj{})
		case "PATCH":
			res = h.c.PatchJSON(tc.path, core.Obj{})
		case "DELETE":
			res = h.c.Delete(tc.path)
		}
		res.AssertStatus(401).AssertJSON(map[string]any{"error": "not signed in"})
	}
}

// server.js's dispatcher only maps an item id or a sha256; anything else is no route at all, even
// before the library's switch or a session is looked at.
func TestAMalformedIdOrHashIsNotARoute(t *testing.T) {
	h := app(t, nil)
	h.c.Get("/api/shared/nope").AssertStatus(404).AssertJSON(map[string]any{"error": "not found"})
	h.c.Get("/api/shared/s_AAAAAAAAAAAAAAAA").AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
	h.c.Get("/api/shared/media/" + strings.Repeat("A", 64)).AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
	h.c.PostJSON("/api/admin/shared/nope", core.Obj{}).AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
	h.c.PostJSON("/api/admin/users/!bad!/sharing", core.Obj{}).AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
	h.c.PatchJSON("/api/shared/nope", core.Obj{}).AssertStatus(404).
		AssertJSON(map[string]any{"error": "not found"})
	h.c.Delete("/api/shared/nope").AssertStatus(404).AssertJSON(map[string]any{"error": "not found"})
}

func TestPublishNeedsTheTickTheTypeAndTheFiles(t *testing.T) {
	h := app(t, nil)
	body := core.Obj{"type": "tip", "payload": core.Obj{"exId": "0001", "text": "Knees out."}}

	body["consent"] = core.Obj{"v": 1, "hash": strings.Repeat("x", 64)}
	h.as("u1").PostJSON("/api/shared", body).AssertStatus(400).
		AssertJSON(map[string]any{"error": "tick that it is yours to share", "code": "consent-own"})

	body["consent"] = core.Obj{"v": 1, "hash": strings.Repeat("x", 64), "own": true}
	h.as("u1").PostJSON("/api/shared", body).AssertStatus(409).
		AssertJSON(map[string]any{"code": "consent-outdated", "consent": consent.CurrentConsent("library")})

	h.share("u1", core.Obj{"type": "photo", "payload": core.Obj{"media": []any{}}}).
		AssertStatus(400).AssertJSON(map[string]any{"code": "type-off"})

	pic := cleanJPEG(600)
	hash := h.upload(t, "u1", "jpg", pic)
	missing := h.share("u1", exerciseBody(strings.Repeat("f", 64), 600, "Cable thing"))
	missing.AssertStatus(409).AssertJSON(map[string]any{
		"error": "upload these files first", "code": "media-missing",
		"missing": []any{strings.Repeat("f", 64)},
	})

	created := h.share("u1", exerciseBody(hash, len(pic), "Cable thing"))
	created.AssertStatus(201)
	got := jsonOf(t, created)
	id, _ := got["id"].(string)
	if !library.ItemIDRe.MatchString(id) {
		t.Fatalf("id %q is not a shared item id", id)
	}
	if got["status"] != "live" {
		t.Fatalf("status %v, want live", got["status"])
	}
	item, _ := got["item"].(map[string]any)
	if item["media"].([]any)[0] != hash {
		t.Fatalf("the item does not name its file: %v", item["media"])
	}
	by, _ := item["by"].(map[string]any)
	if by["name"] != "Ana" {
		t.Fatalf("by.name %v, want Ana", by["name"])
	}
	if _, ok := item["importers"]; ok {
		t.Fatal("importers must never be sent to a client")
	}
	if _, ok := item["reports"]; ok {
		t.Fatal("reports must never be sent to a client")
	}
}

func TestBrowseSearchPageAndWhatOnlyTheOwnerSees(t *testing.T) {
	h := app(t, nil)
	tip := h.share("u1", core.Obj{"type": "tip", "title": "Squat tip",
		"payload": core.Obj{"exId": "0001", "exName": "Squat", "text": "Knees out, chest up."}})
	tipID := jsonOf(t, tip)["id"].(string)
	pic := cleanJPEG(500)
	hash := h.upload(t, "u1", "jpg", pic)
	h.share("u1", core.Obj{"type": "exercise", "title": "Banded walk", "src": "ex:042",
		"payload": core.Obj{"ex": core.Obj{"n": "Banded walk"}, "media": imageRef(hash, len(pic))}}).AssertStatus(201)
	h.share("u1", core.Obj{"type": "tip", "title": "Row tip",
		"payload": core.Obj{"exId": "0002", "text": "Elbows in."}}).AssertStatus(201)

	list := h.as("u2").Get("/api/shared").AssertStatus(200)
	page := jsonOf(t, list)
	if page["total"].(float64) != 3 {
		t.Fatalf("total %v, want 3", page["total"])
	}
	card := page["items"].([]any)[0].(map[string]any)
	if _, ok := card["mine"]; ok {
		t.Fatal("someone else's card says mine")
	}
	if _, ok := card["src"]; ok {
		t.Fatal("only the owner learns which of their things it is")
	}

	byType := jsonOf(t, h.as("u2").Get("/api/shared?type=exercise"))
	if byType["total"].(float64) != 1 {
		t.Fatalf("type filter left %v items", byType["total"])
	}
	byEx := jsonOf(t, h.as("u2").Get("/api/shared?ex=0001"))
	if len(byEx["items"].([]any)) != 1 {
		t.Fatalf("ex filter left %v items", len(byEx["items"].([]any)))
	}
	if jsonOf(t, h.as("u2").Get("/api/shared?q=trumpet"))["total"].(float64) != 0 {
		t.Fatal("a word nobody wrote matched")
	}
	if jsonOf(t, h.as("u2").Get("/api/shared?q=knees"))["total"].(float64) != 1 {
		t.Fatal("a word from the tip did not match")
	}
	mine := jsonOf(t, h.as("u1").Get("/api/shared?mine=1"))
	if mine["total"].(float64) != 3 {
		t.Fatalf("mine=1 left %v items", mine["total"])
	}
	var ownCard map[string]any
	for _, iv := range mine["items"].([]any) {
		card := iv.(map[string]any)
		if card["id"] == tipID {
			ownCard = card
		}
	}
	if ownCard == nil {
		t.Fatal("mine=1 lost the tip")
	}
	if ownCard["mine"] != true {
		t.Fatal("the owner does not see mine")
	}
	var exercise map[string]any
	for _, iv := range mine["items"].([]any) {
		card := iv.(map[string]any)
		if card["type"] == "exercise" {
			exercise = card
		}
	}
	if exercise == nil || exercise["src"] != "ex:042" {
		t.Fatalf("src %v, want ex:042", exercise)
	}
	if next := jsonOf(t, h.as("u2").Get("/api/shared"))["next"]; next != nil {
		t.Fatalf("a page of three says next=%v", next)
	}

	one := jsonOf(t, h.as("u2").Get("/api/shared/"+tipID))
	full, _ := one["item"].(map[string]any)
	payload, _ := full["payload"].(map[string]any)
	if payload["text"] != "Knees out, chest up." {
		t.Fatalf("the detail lost the payload: %v", one)
	}
}

func TestAPlanIsOnlySummarisedUntilOpenedInFull(t *testing.T) {
	h := app(t, nil)
	created := h.share("u1", core.Obj{"type": "plan", "title": "Three days", "payload": core.Obj{
		"bundle": core.Obj{
			"routines": []any{core.Obj{"name": "Legs", "ex": []any{
				core.Obj{"id": "0042"}, core.Obj{"id": "0043"}, core.Obj{"id": "0042"}}}},
			"programmes": []any{}, "week": core.Obj{"mon": 1, "wed": 2}, "customEx": []any{core.Obj{"id": "cx1"}},
		},
	}})
	created.AssertStatus(201)

	card := jsonOf(t, h.as("u2").Get("/api/shared"))["items"].([]any)[0].(map[string]any)
	if _, ok := card["payload"]; ok {
		t.Fatal("a plan's bundle left the server in the browse card")
	}
	summary, _ := card["summary"].(map[string]any)
	if summary["programmes"].(float64) != 0 || summary["days"].(float64) != 2 || summary["customEx"].(float64) != 1 {
		t.Fatalf("summary %v", summary)
	}
	if len(summary["exIds"].([]any)) != 2 {
		t.Fatalf("exIds %v, want two distinct", summary["exIds"])
	}
}

func TestAvatarIsOnePerPersonAndRidesEveryCard(t *testing.T) {
	h := app(t, nil)
	first := cleanJPEG(700)
	firstHash := h.upload(t, "u1", "jpg", first)
	second := cleanJPEG(800)
	secondHash := h.upload(t, "u1", "jpg", second)
	h.share("u1", core.Obj{"type": "avatar", "payload": core.Obj{"m": imageRef(firstHash, len(first))}}).
		AssertStatus(201)

	tip := h.share("u1", core.Obj{"type": "tip", "payload": core.Obj{"exId": "0001", "text": "Breathe."}})
	tip.AssertStatus(201)
	by := jsonOf(t, tip)["item"].(map[string]any)["by"].(map[string]any)
	if by["avatar"] != firstHash {
		t.Fatalf("by.avatar %v, want %s", by["avatar"], firstHash)
	}

	h.share("u1", core.Obj{"type": "avatar", "payload": core.Obj{"m": imageRef(secondHash, len(second))}}).
		AssertStatus(201)
	// One live picture per person: the old one is withdrawn, not deleted.
	var live, withdrawn int
	for _, it := range library.Default().All() {
		item, _ := it.(core.Obj)
		if core.Str(item, "type") != "avatar" || core.Str(item, "owner") != "u1" {
			continue
		}
		switch core.Str(item, "status") {
		case "live":
			live++
			if media := core.List(item, "media"); len(media) != 1 || media[0] != secondHash {
				t.Fatalf("the live avatar is not the new one: %v", media)
			}
		case "withdrawn":
			withdrawn++
		}
	}
	if live != 1 || withdrawn != 1 {
		t.Fatalf("avatar items live=%d withdrawn=%d, want 1 and 1", live, withdrawn)
	}
}

func TestEditIsTheOwnersAndTheRevTheySaw(t *testing.T) {
	h := app(t, nil)
	created := h.share("u1", core.Obj{"type": "measures", "title": "Points",
		"payload": core.Obj{"fields": []any{core.Obj{"name": "Calf", "unit": "cm"}}}})
	id := jsonOf(t, created)["id"].(string)

	h.as("u2").PatchJSON("/api/shared/"+id, core.Obj{"rev": 1, "title": "Mine now"}).
		AssertStatus(403).AssertJSON(map[string]any{"code": "not-owner"})
	h.as("u1").PatchJSON("/api/shared/"+id, core.Obj{"title": "Old"}).
		AssertStatus(412).AssertJSON(map[string]any{"code": "rev-mismatch", "rev": 1.0})
	// A header that is present decides, even when it is empty.
	h.as("u1").WithHeader("If-Match", "").PatchJSON("/api/shared/"+id, core.Obj{"rev": 1, "title": "Old"}).
		AssertStatus(412).AssertJSON(map[string]any{"code": "rev-mismatch"})

	up := h.as("u1").WithHeader("If-Match", "1").PatchJSON("/api/shared/"+id, core.Obj{
		"payload": core.Obj{"fields": []any{core.Obj{"name": "Calf", "unit": "cm"}, core.Obj{"name": "Neck", "unit": "cm"}}}})
	up.AssertStatus(200)
	got := jsonOf(t, up)
	if got["version"].(float64) != 2 || got["rev"].(float64) != 2 {
		t.Fatalf("version/rev after edit: %v/%v", got["version"], got["rev"])
	}
	item := jsonOf(t, h.as("u2").Get("/api/shared/"+id))["item"].(map[string]any)
	fields := item["payload"].(map[string]any)["fields"].([]any)
	if len(fields) != 2 {
		t.Fatalf("the new version has %d fields", len(fields))
	}

	// Title-only edit, with the rev in the body.
	h.as("u1").PatchJSON("/api/shared/"+id, core.Obj{"rev": 2, "title": "New title"}).AssertStatus(200)
	if jsonOf(t, h.as("u2").Get("/api/shared/"+id))["item"].(map[string]any)["title"] != "New title" {
		t.Fatal("the title did not change")
	}
}

func TestWithdrawStopsItForEveryoneButTheOwner(t *testing.T) {
	h := app(t, nil)
	created := h.share("u1", core.Obj{"type": "tip", "payload": core.Obj{"exId": "0001", "text": "One"}})
	id := jsonOf(t, created)["id"].(string)
	h.as("u2").Delete("/api/shared/" + id).AssertStatus(403).
		AssertJSON(map[string]any{"code": "not-owner"})
	h.as("u1").Delete("/api/shared/" + id).AssertStatus(200).
		AssertJSON(map[string]any{"status": "withdrawn"})
	if jsonOf(t, h.as("u2").Get("/api/shared"))["total"].(float64) != 0 {
		t.Fatal("a withdrawn item is still in the browse")
	}
	h.as("u2").Get("/api/shared/" + id).AssertStatus(404).
		AssertJSON(map[string]any{"error": "no such item", "code": "not-found"})
	h.as("u2").PostJSON("/api/shared/"+id+"/import", core.Obj{}).AssertStatus(404)
	own := jsonOf(t, h.as("u1").Get("/api/shared?mine=1"))["items"].([]any)[0].(map[string]any)
	if own["status"] != "withdrawn" {
		t.Fatalf("the owner no longer sees it as withdrawn: %v", own["status"])
	}
	// Stopping twice is not an error.
	h.as("u1").Delete("/api/shared/" + id).AssertStatus(200)
}

func TestImportCopiesTheFileAndPaysOnce(t *testing.T) {
	h := app(t, nil)
	pic := cleanJPEG(900)
	hash := h.upload(t, "u1", "jpg", pic)
	face := cleanJPEG(600)
	faceHash := h.upload(t, "u1", "jpg", face)
	created := h.share("u1", exerciseBody(hash, len(pic), "Sandbag"))
	id := jsonOf(t, created)["id"].(string)

	imp := h.as("u2").PostJSON("/api/shared/"+id+"/import", core.Obj{})
	imp.AssertStatus(200)
	got := jsonOf(t, imp)
	if got["title"] != "Sandbag" {
		t.Fatalf("import title %v", got["title"])
	}
	if media := got["media"].([]any); len(media) != 1 || media[0] != hash {
		t.Fatalf("import media %v", got["media"])
	}
	origin := got["origin"].(map[string]any)
	if origin["kind"] != "library" || origin["by"] != "Ana" || origin["id"] != id || origin["server"] != testOrigin {
		t.Fatalf("origin %v", origin)
	}
	if _, err := os.Stat(filepath.Join(h.dir, "uploads", "u2", hash+".jpg")); err != nil {
		t.Fatalf("the import did not land in Bo's folder: %v", err)
	}
	h.as("u2").PostJSON("/api/shared/"+id+"/import", core.Obj{}).AssertStatus(200)
	if stats := jsonOf(t, h.as("u3").Get("/api/shared/"+id))["item"].(map[string]any)["stats"].(map[string]any); stats["imports"].(float64) != 1 {
		t.Fatalf("imports counted %v, want 1", stats["imports"])
	}

	// A face is only to look at.
	av := h.share("u1", core.Obj{"type": "avatar", "payload": core.Obj{"m": imageRef(faceHash, len(face))}})
	avID := jsonOf(t, av)["id"].(string)
	h.as("u2").PostJSON("/api/shared/"+avID+"/import", core.Obj{}).AssertStatus(403).
		AssertJSON(map[string]any{"error": "this one is only to look at", "code": "not-importable"})
}

func TestSharedMediaIsOnlyForAVisibleItem(t *testing.T) {
	h := app(t, nil)
	pic := cleanJPEG(1000)
	hash := h.upload(t, "u1", "jpg", pic)
	created := h.share("u1", exerciseBody(hash, len(pic), "Sandbag"))
	id := jsonOf(t, created)["id"].(string)

	res := h.as("u2").Get("/api/shared/media/" + hash)
	res.AssertStatus(200).
		AssertHeader("Content-Type", "image/jpeg").
		AssertHeader("X-Content-Type-Options", "nosniff").
		AssertHeader("Content-Disposition", `inline; filename="`+hash+`.jpg"`)
	if res.Body != string(pic) {
		t.Fatal("the preview came back changed")
	}
	h.as("u2").Get("/api/shared/media/" + strings.Repeat("0", 64)).AssertStatus(404).
		AssertJSON(map[string]any{"error": "no such file", "code": "media-missing"})

	// Hidden: the owner and an admin still see it, everybody else gets the same 404.
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "hide", "reason": "checking"}).
		AssertStatus(200)
	h.as("u2").Get("/api/shared/media/" + hash).AssertStatus(404)
	h.as("u1").Get("/api/shared/media/" + hash).AssertStatus(200)
	h.as("uadm").Get("/api/shared/media/" + hash).AssertStatus(200)
}

func TestReportNeverYourOwnOncePerPersonAndHidesAtTheThreshold(t *testing.T) {
	h := app(t, nil)
	created := h.share("u1", core.Obj{"type": "tip", "payload": core.Obj{"exId": "0001", "text": "One"}})
	id := jsonOf(t, created)["id"].(string)

	h.as("u1").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "spam"}).
		AssertStatus(403).AssertJSON(map[string]any{"error": "that one is yours", "code": "own-item"})
	bad := h.as("u2").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "nope"})
	bad.AssertStatus(400).AssertJSON(map[string]any{"code": "bad-reason"})
	if reasons := jsonOf(t, bad)["reasons"].([]any); len(reasons) != len(library.ReportReasons) {
		t.Fatalf("reasons %v", reasons)
	}
	h.as("u2").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "spam", "note": "Too loud"}).
		AssertStatus(200).AssertJSON(map[string]any{"ok": true, "status": "live"})
	h.as("u2").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "spam"}).
		AssertStatus(409).AssertJSON(map[string]any{"code": "already-reported"})
	h.as("u3").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "offensive"}).
		AssertStatus(200).AssertJSON(map[string]any{"status": "live"})
	// The third person, or one licence report, is enough.
	h.as("u4").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "licensed"}).
		AssertStatus(200).AssertJSON(map[string]any{"status": "pending"})
	if jsonOf(t, h.as("u2").Get("/api/shared"))["total"].(float64) != 0 {
		t.Fatal("a pending item is still browsable")
	}
	h.as("u2").PostJSON("/api/shared/"+id+"/import", core.Obj{}).AssertStatus(404)
	own := jsonOf(t, h.as("u1").Get("/api/shared?mine=1"))["items"].([]any)[0].(map[string]any)
	if own["status"] != "pending" {
		t.Fatalf("the owner sees %v, want pending", own["status"])
	}
}
