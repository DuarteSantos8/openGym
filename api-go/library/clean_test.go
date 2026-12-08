// Ported from api/test/library-unit.test.js: the "texts: ..." and "payloads: ..." cases, plus the
// small cleanLang checks the routes rely on.
package library

import (
	"errors"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"app/core"
)

func TestTextsControlAndBidiOutLengthsCappedLinksHTTPOnly(t *testing.T) {
	if got, want := CleanText("Gong\u202e gnoG\u0007", 60, false), "Gong gnoG"; got != want {
		t.Fatalf("bidi and control: got %q, want %q", got, want)
	}
	if got := CleanText(strings.Repeat("x", 100), 60, false); len(got) != 60 {
		t.Fatalf("cap: got %d characters", len(got))
	}
	if got := CleanURL("javascript:alert(1)"); got != "" {
		t.Fatalf("javascript link: got %q", got)
	}
	if got := CleanURL("https://user:pw@example.com/x"); got != "" {
		t.Fatalf("a link with a password: got %q", got)
	}
	if got, want := CleanURL("https://example.com/x"), "https://example.com/x"; got != want {
		t.Fatalf("plain link: got %q, want %q", got, want)
	}
	// What the JS URL would add: a bare host gets its path.
	if got, want := CleanURL("https://example.com"), "https://example.com/"; got != want {
		t.Fatalf("bare host: got %q, want %q", got, want)
	}
	if got := CleanText("two\nlines", 60, false); got != "two lines" {
		t.Fatalf("one line: got %q", got)
	}
	if got := CleanText("a\r\n\n\n\nb", 60, true); got != "a\n\nb" {
		t.Fatalf("three blank lines become one: got %q", got)
	}
}

func TestCleanLang(t *testing.T) {
	for _, good := range []string{"en", "pt", "pt-BR", "zh-Hans"} {
		if got := CleanLang(good); got != good {
			t.Fatalf("%q: got %q", good, got)
		}
	}
	for _, bad := range []any{"x", "EN", "pt-", "", 3.0, nil} {
		if got := CleanLang(bad); got != "en" {
			t.Fatalf("%v: got %q, want en", bad, got)
		}
	}
}

func TestPayloadsPerTypeNoCatalogueIDsRefsCollectedProtoKeysGone(t *testing.T) {
	m := core.Obj{
		"kind": "image", "hash": hashOf(1), "mime": "image/webp",
		"size": 10.0, "width": 2.0, "height": 2.0,
		"poster": core.Obj{"hash": hashOf(2), "mime": "image/webp", "size": 5.0, "width": 2.0, "height": 2.0},
	}
	ex, err := CleanPayload("exercise", core.Obj{
		"ex":    core.Obj{"n": "Walk", "id": "0001", "_ts": 3.0, "shared": core.Obj{"id": "s"}, "sm": core.Arr{"glutes", 4.0}},
		"media": m,
	})
	if err != nil {
		t.Fatalf("an exercise: %v", err)
	}
	cleaned := core.Sub(ex, "ex")
	if _, ok := cleaned["id"]; ok {
		t.Fatal("the catalogue id survived")
	}
	if _, ok := cleaned["_ts"]; ok {
		t.Fatal("_ts survived")
	}
	if got, want := cleaned["sm"], (core.Arr{"glutes", 4.0}); !reflect.DeepEqual(got, want) {
		t.Fatalf("sm: got %v, want %v", got, want)
	}
	if got, want := RefsOf(ex), []string{hashOf(1), hashOf(2)}; !reflect.DeepEqual(got, want) {
		t.Fatalf("refs: got %v, want %v", got, want)
	}
	if _, err := CleanPayload("sound", core.Obj{"name": "x"}); err == nil {
		t.Fatal("a sound without its file was accepted")
	} else if le := asLibraryError(err); le == nil {
		t.Fatalf("a sound's refusal is not a LibraryError: %v", err)
	}
	if _, err := CleanPayload("nope", core.Obj{}); err == nil || asLibraryError(err).Code != "type-off" {
		t.Fatalf("an unknown type: got %v", err)
	}

	// The prototype keys a JSON body can carry are dropped, and what is left is plain data.
	var plan any
	if err := core.Unmarshal([]byte(`{"bundle":{"routines":[{"name":"A","__proto__":{"x":1}}]}}`), &plan); err != nil {
		t.Fatal(err)
	}
	cleanedPlan, err := CleanPayload("plan", plan)
	if err != nil {
		t.Fatalf("a plan: %v", err)
	}
	first := core.Records(core.Sub(cleanedPlan, "bundle")["routines"])[0]
	if _, ok := first["x"]; ok {
		t.Fatal("__proto__ became a plain key")
	}
	if _, ok := first["__proto__"]; ok {
		t.Fatal("__proto__ survived")
	}

	if _, err := CleanPayload("equipment", core.Obj{"profile": core.Obj{"m": m}}); err == nil {
		t.Fatal("a gym profile with a file was accepted")
	} else if asLibraryError(err).Message != "a gym profile carries no files" {
		t.Fatalf("equipment: got %v", err)
	}

	look, err := CleanPayload("look", core.Obj{
		"flame":  core.Obj{"v": "🔥", "c": "#FF0000"},
		"freeze": core.Obj{"v": "<img>"},
	})
	if err != nil {
		t.Fatalf("a look: %v", err)
	}
	if want := (core.Obj{"flame": core.Obj{"v": "🔥", "c": "#ff0000"}}); !reflect.DeepEqual(look, want) {
		t.Fatalf("look: got %v, want %v", look, want)
	}

	fields := core.Arr{}
	for i := 0; i < 30; i++ {
		fields = append(fields, core.Obj{"name": "F" + strconv.Itoa(i), "unit": "cm"})
	}
	measures, err := CleanPayload("measures", core.Obj{"fields": fields})
	if err != nil {
		t.Fatalf("measures: %v", err)
	}
	if got := len(core.List(measures, "fields")); got != 20 {
		t.Fatalf("measures fields: got %d, want 20", got)
	}
}

func TestPayloadsThatStayOnThePhoneAreRefused(t *testing.T) {
	one := core.Obj{"kind": "video", "hash": hashOf(3), "mime": "video/mp4", "size": 10.0, "width": 2.0, "height": 2.0}
	if _, err := CleanPayload("progress", core.Obj{"media": core.Arr{one}}); err != nil {
		t.Fatalf("a shared video: %v", err)
	}
	local := core.Obj{"media": core.Arr{core.Obj{"local": true}}}
	_, err := CleanPayload("progress", local)
	le := asLibraryError(err)
	if le == nil || le.Status != 422 || le.Code != "media-local" {
		t.Fatalf("a local video: got %v", err)
	}
	if _, err := CleanPayload("formvideo", core.Obj{"media": core.Arr{core.Obj{
		"kind": "image", "hash": hashOf(4), "mime": "image/webp", "size": 10.0, "width": 2.0, "height": 2.0,
	}}}); err == nil {
		t.Fatal("a still image as a form check was accepted")
	}
}

func TestSearchTextOf(t *testing.T) {
	item := core.Obj{
		"title": "Box squat", "desc": "legs",
		"type":    "plan",
		"payload": core.Obj{"bundle": core.Obj{"routines": core.Arr{core.Obj{"name": "Leg Day"}}}},
	}
	if got, want := SearchTextOf(item), "box squat legs leg day"; got != want {
		t.Fatalf("search text: got %q, want %q", got, want)
	}
}

func asLibraryError(err error) *LibraryError {
	var le *LibraryError
	if errors.As(err, &le) {
		return le
	}
	return nil
}
