package datasync

import (
	"strconv"
	"testing"

	"app/core"
)

// A document keeps only the newest WIDKeep write ids of its ancestry.
func TestWidsKeepTheNewestFifty(t *testing.T) {
	cur := core.Obj{"_wids": core.Arr{}, "_wid": "newest"}
	for i := 0; i < 60; i++ {
		cur["_wids"] = append(cur["_wids"].(core.Arr), "w"+strconv.Itoa(i))
	}
	got := widsOf(cur)
	if len(got) != WIDKeep {
		t.Fatalf("kept %d write ids, want %d", len(got), WIDKeep)
	}
	if got[len(got)-1] != "newest" {
		t.Fatalf("the newest id is last, got %v", got[len(got)-1])
	}
	if got[0] != "w11" {
		t.Fatalf("the oldest kept is w11, got %v", got[0])
	}
}

func TestWidsIgnoreWhatIsNotAString(t *testing.T) {
	got := widsOf(core.Obj{"_wids": core.Arr{"a", 7, nil, "b"}, "_wid": "c"})
	want := core.Arr{"a", "b", "c"}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}
