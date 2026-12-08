package library_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"app/core"
	"app/library"
)

func publishTip(t *testing.T, h *shared, uid, text string) string {
	t.Helper()
	created := h.share(uid, core.Obj{"type": "tip", "title": text,
		"payload": core.Obj{"exId": "0001", "text": text}})
	created.AssertStatus(201)
	return jsonOf(t, created)["id"].(string)
}

func TestTheModerationListIsForModeratorsAndCountsTheQueue(t *testing.T) {
	h := app(t, nil)
	id := publishTip(t, h, "u1", "One")
	h.as("u2").Get("/api/admin/shared").AssertStatus(403).
		AssertJSON(map[string]any{"error": "forbidden", "code": "forbidden"})

	h.as("u4").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "spam"}).AssertStatus(200)
	mod := h.as("uadm").Get("/api/admin/shared?reported=1").AssertStatus(200)
	got := jsonOf(t, mod)
	counts := got["counts"].(map[string]any)
	if counts["reported"].(float64) != 1 || counts["pending"].(float64) != 0 || counts["all"].(float64) != 1 {
		t.Fatalf("counts %v", counts)
	}
	item := got["items"].([]any)[0].(map[string]any)
	if item["owner"].(map[string]any)["name"] != "Ana" {
		t.Fatalf("owner %v", item["owner"])
	}
	if item["importers"].(float64) != 0 {
		t.Fatalf("importers %v", item["importers"])
	}
	reports := item["reports"].([]any)
	if len(reports) != 1 || reports[0].(map[string]any)["by"] != "Dora" {
		t.Fatalf("reports %v", reports)
	}
	if item["consent"].(map[string]any)["v"] == nil {
		t.Fatalf("consent %v", item["consent"])
	}
	if got["review"] != false {
		t.Fatalf("review %v", got["review"])
	}

	// The filters still apply.
	if len(jsonOf(t, h.as("uadm").Get("/api/admin/shared?status=pending"))["items"].([]any)) != 0 {
		t.Fatal("a status filter let a live item through")
	}
	if len(jsonOf(t, h.as("uadm").Get("/api/admin/shared?type=sound"))["items"].([]any)) != 0 {
		t.Fatal("a type filter let a tip through")
	}
	if len(jsonOf(t, h.as("uadm").Get("/api/admin/shared?owner=u2"))["items"].([]any)) != 0 {
		t.Fatal("an owner filter let Ana's item through")
	}
}

func TestApproveHideAndRestoreNeedAReasonAndTheQueueFollows(t *testing.T) {
	h := app(t, nil)
	id := publishTip(t, h, "u1", "One")
	h.as("u4").PostJSON("/api/shared/"+id+"/report", core.Obj{"reason": "spam"}).AssertStatus(200)

	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "approve"}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "a short reason, please", "code": "reason-needed"})
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "ban", "reason": "x"}).
		AssertStatus(400).AssertJSON(map[string]any{"code": "bad-action"})

	approved := h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "approve", "reason": "just loud"})
	approved.AssertStatus(200).AssertJSON(map[string]any{"status": "live"})
	if jsonOf(t, h.as("u4").Get("/api/shared"))["total"].(float64) != 1 {
		t.Fatal("approve did not bring it back")
	}
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "hide", "reason": "checking"}).
		AssertJSON(map[string]any{"status": "hidden"})
	if jsonOf(t, h.as("u4").Get("/api/shared"))["total"].(float64) != 0 {
		t.Fatal("hide left it browsable")
	}
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "restore", "reason": "fine"}).
		AssertJSON(map[string]any{"status": "live"})
	// The reason is one line, control characters turned into spaces, at most 200.
	long := "a\x01" + strings.Repeat("a", 300)
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "hide", "reason": long}).AssertStatus(200)

	h.as("uadm").PostJSON("/api/admin/shared/s_bbbbbbbbbbbbbbbb", core.Obj{"action": "hide", "reason": "x"}).
		AssertStatus(404).AssertJSON(map[string]any{"code": "not-found"})
}

func TestRemoveTakesTheFilesAndOnlyTheCopiesAnImportMade(t *testing.T) {
	h := app(t, nil)
	pic := cleanJPEG(900)
	hash := h.upload(t, "u1", "jpg", pic)
	created := h.share("u1", exerciseBody(hash, len(pic), "Sandbag"))
	id := jsonOf(t, created)["id"].(string)
	h.as("u2").PostJSON("/api/shared/"+id+"/import", core.Obj{}).AssertStatus(200)
	if _, err := os.Stat(filepath.Join(h.dir, "uploads", "u2", hash+".jpg")); err != nil {
		t.Fatalf("the import did not land: %v", err)
	}

	rm := h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "remove", "reason": "licensed"})
	rm.AssertStatus(200)
	got := jsonOf(t, rm)
	if got["status"] != "removed" || got["copiesRemoved"].(float64) != 1 {
		t.Fatalf("removal answered %v", got)
	}
	if _, err := os.Stat(filepath.Join(h.dir, "uploads", "u2", hash+".jpg")); err == nil {
		t.Fatal("the importer's copy stayed")
	}
	if _, err := os.Stat(filepath.Join(h.dir, "shared", "media", hash+".jpg")); err == nil {
		t.Fatal("the shared file stayed")
	}
	// Blocked for good: the hash cannot be shared again.
	again := h.share("u1", exerciseBody(hash, len(pic), "Sandbag again"))
	again.AssertStatus(422).AssertJSON(map[string]any{"code": "media-blocked"})
	// The row stays, with its status and no payload.
	row := libraryDefaultItem(t, id)
	if core.Str(row, "status") != "removed" || row["payload"] != nil {
		t.Fatalf("removed row %v", row)
	}
	// Twice is a conflict.
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "remove", "reason": "again"}).
		AssertStatus(409).AssertJSON(map[string]any{"code": "removed"})
}

func TestTheOwnerMayWithdrawButAnAdminCanStillRemove(t *testing.T) {
	h := app(t, nil)
	id := publishTip(t, h, "u1", "One")
	h.as("u1").Delete("/api/shared/" + id).AssertStatus(200)
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "hide", "reason": "x"}).
		AssertStatus(409).AssertJSON(map[string]any{"code": "withdrawn"})
	h.as("uadm").PostJSON("/api/admin/shared/"+id, core.Obj{"action": "remove", "reason": "licensed"}).
		AssertStatus(200).AssertJSON(map[string]any{"status": "removed"})
}

func TestBanPausesSharingAndUnbanBringsBackOnlyWhatWasLive(t *testing.T) {
	h := app(t, nil)
	live := publishTip(t, h, "u1", "One")
	hidden := publishTip(t, h, "u1", "Two")
	h.as("uadm").PostJSON("/api/admin/shared/"+hidden, core.Obj{"action": "hide", "reason": "off topic"}).
		AssertStatus(200)

	h.as("u2").PostJSON("/api/admin/users/u1/sharing", core.Obj{"banned": true, "reason": "spam"}).
		AssertStatus(403)
	h.as("uadm").PostJSON("/api/admin/users/u1/sharing", core.Obj{"banned": true}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "a short reason, please", "code": "reason-needed"})
	h.as("uadm").PostJSON("/api/admin/users/uadm/sharing", core.Obj{"banned": true, "reason": "me"}).
		AssertStatus(400).AssertJSON(map[string]any{"error": "not on yourself", "code": "self"})
	h.as("uadm").PostJSON("/api/admin/users/nobody/sharing", core.Obj{"banned": true, "reason": "x"}).
		AssertStatus(404).AssertJSON(map[string]any{"error": "no such user", "code": "not-found"})

	ban := h.as("uadm").PostJSON("/api/admin/users/u1/sharing", core.Obj{"banned": true, "reason": "spam wave"})
	ban.AssertStatus(200).AssertJSON(map[string]any{"banned": true, "items": 1.0})
	h.share("u1", core.Obj{"type": "tip", "payload": core.Obj{"exId": "0003", "text": "Three"}}).
		AssertStatus(403).AssertJSON(map[string]any{"code": "banned"})
	h.as("u1").PatchJSON("/api/shared/"+live, core.Obj{"rev": 1, "title": "x"}).
		AssertStatus(403).AssertJSON(map[string]any{"code": "banned"})
	if jsonOf(t, h.as("u2").Get("/api/shared"))["total"].(float64) != 0 {
		t.Fatal("a banned person's item is still browsable")
	}

	h.as("uadm").PostJSON("/api/admin/users/u1/sharing", core.Obj{"banned": false}).
		AssertStatus(200).AssertJSON(map[string]any{"banned": false, "items": 1.0})
	back := jsonOf(t, h.as("u2").Get("/api/shared"))["items"].([]any)
	if len(back) != 1 || back[0].(map[string]any)["id"] != live {
		t.Fatalf("unban brought back %v, want only %s", back, live)
	}
}

func TestTheTwentyFirstShareInAnHourIsRateLimited(t *testing.T) {
	h := app(t, nil)
	for i := 0; i < 20; i++ {
		h.share("u1", core.Obj{"type": "tip", "payload": core.Obj{"exId": "0001", "text": "Tip"}}).
			AssertStatus(201)
	}
	res := h.share("u1", core.Obj{"type": "tip", "payload": core.Obj{"exId": "0001", "text": "one more"}})
	res.AssertStatus(429).AssertJSON(map[string]any{"error": "slow down a little", "code": "rate-limited"})
	if res.Header.Get("Retry-After") == "" {
		t.Fatal("a 429 without Retry-After")
	}
}

// libraryDefaultItem reads one row straight out of the store, for what no client may see.
func libraryDefaultItem(t *testing.T, id string) core.Obj {
	t.Helper()
	it := library.Default().Get(id)
	if it == nil {
		t.Fatalf("no item %s", id)
	}
	return it
}
