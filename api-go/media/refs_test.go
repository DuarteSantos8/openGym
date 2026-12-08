/*
ReferencedHashes decides which stored files the server keeps. The app has its own copy

	(frontend/src/lib/media-refs.js) deciding which local files the device keeps, and the two must
	never disagree: a hash the server counts and the device does not is a file one side deletes
	while the other still shows it. Both are tested against this one fixture.
*/
package media

import (
	"os"
	"path/filepath"
	"sort"
	"testing"

	"app/core"
)

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func TestReferencedHashesFixture(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "api", "test", "fixtures", "media-refs.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		ReferencedHashes []struct {
			Name   string   `json:"name"`
			State  any      `json:"state"`
			Expect []string `json:"expect"`
		} `json:"referencedHashes"`
	}
	if err := core.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if len(fixture.ReferencedHashes) < 10 {
		t.Fatalf("the shared fixture has %d cases", len(fixture.ReferencedHashes))
	}
	for _, c := range fixture.ReferencedHashes {
		state, _ := c.State.(core.Obj)
		got := sortedKeys(ReferencedHashes(state))
		want := append([]string{}, c.Expect...)
		sort.Strings(want)
		if len(got) != len(want) {
			t.Fatalf("%s: got %v, want %v", c.Name, got, want)
		}
		for i := range got {
			if got[i] != want[i] {
				t.Fatalf("%s: got %v, want %v", c.Name, got, want)
			}
		}
	}
}

func TestReferencedHashesNeverThrows(t *testing.T) {
	for _, S := range []core.Obj{
		nil,
		{},
		{"customEx": nil},
		{"customEx": core.Arr{core.Obj{"media": nil}}},
		{"customEx": core.Arr{core.Obj{"media": core.Obj{"poster": "x"}}}},
		{"sounds": "x"},
		{"avatar": core.Arr{}},
		{"workouts": core.Obj{"w": core.Obj{"media": core.Arr{"x"}}}},
	} {
		if got := ReferencedHashes(S); len(got) != 0 {
			t.Fatalf("%v: %v", S, got)
		}
	}
}

// The media part of api/test/small-fixes-data-safety.test.js: a day's photo is kept, and the
// document that carries it is untouched by the walk.
func TestReferencedHashesDayPhotos(t *testing.T) {
	solid := func(n int) string {
		s := ""
		for i := 0; i < 64; i++ {
			s += string(rune('0' + n))
		}
		return s
	}
	photo := func(h string) core.Obj {
		return core.Obj{"kind": "image", "hash": h, "mime": "image/webp", "size": 1000,
			"width": 800, "height": 600, "at": 1}
	}
	S := core.Obj{
		"_ts": 100, "unit": "kg",
		"workouts": core.Arr{core.Obj{"id": "w1", "d": "2026-10-01", "start": 1, "entries": core.Arr{},
			"media": core.Arr{photo(solid(1))}, "_ts": 8}},
		"dayPhotos": core.Obj{solid(2): core.Obj{"d": "2026-10-03", "m": photo(solid(2)), "_ts": 11}},
	}
	got := sortedKeys(ReferencedHashes(S))
	want := []string{solid(1), solid(2)}
	sort.Strings(want)
	if len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("got %v, want %v", got, want)
	}
}
