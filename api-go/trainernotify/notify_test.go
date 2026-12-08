package trainernotify

import (
	"strings"
	"testing"
	"time"

	"app/core"
)

func TestNotice(t *testing.T) {
	var item core.Obj
	var langOf string
	pushes := make(chan core.Obj, 1)
	n := CreateNotify(Config{
		AddInbox: func(uid string, it core.Obj) core.Obj { item = it; return core.Obj{"id": "i_1"} },
		SendPush: func(uid string, p core.Obj) error { pushes <- p; return nil },
		LangOf:   func(uid string) string { langOf = uid; return "en" },
	})
	row := n.Notice("u1", "suggest", NoticeOpts{
		From:  core.Obj{"kind": "trainer", "id": "t1", "name": "Sam"},
		Names: []string{"Sam", strings.Repeat("x", 70)},
	})

	if got := core.Str(row, "id"); got != "i_1" {
		t.Errorf("row id = %q", got)
	}
	if core.Str(item, "kind") != "notice" || core.Str(item, "notice") != "suggest" {
		t.Errorf("item = %v", item)
	}
	names := core.List(item, "names")
	if len(names) != 2 || names[0] != "Sam" {
		t.Errorf("names = %v", names)
	}
	if s, _ := names[1].(string); len(s) != 60 {
		t.Errorf("long name = %q, want 60 chars", s)
	}
	if core.Sub(item, "from") == nil {
		t.Error("from missing")
	}
	if _, ok := item["grantId"]; ok {
		t.Error("grantId present when empty")
	}
	if langOf != "u1" {
		t.Errorf("LangOf called with %q", langOf)
	}

	select {
	case p := <-pushes:
		if got := core.Str(p, "tag"); got != "trainer-suggest" {
			t.Errorf("push tag = %q", got)
		}
		if got, want := core.Str(p, "title"), "Sam has an idea for you"; got != want {
			t.Errorf("push title = %q, want %q", got, want)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no push sent")
	}
}

func TestNoticeGrantAndExtra(t *testing.T) {
	var item core.Obj
	n := CreateNotify(Config{AddInbox: func(_ string, it core.Obj) core.Obj { item = it; return it }})
	n.Notice("u1", "comment", NoticeOpts{GrantID: "g1", Extra: core.Obj{"text": "hi", "kind": "over"}})

	if got := core.Str(item, "grantId"); got != "g1" {
		t.Errorf("grantId = %q", got)
	}
	// extra is spread last, as in the JS.
	if core.Str(item, "text") != "hi" || core.Str(item, "kind") != "over" {
		t.Errorf("item = %v", item)
	}
}
