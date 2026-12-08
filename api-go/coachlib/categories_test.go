package coachlib

import (
	"reflect"
	"testing"

	"app/core"
)

// Port of the shareOf cases in api/test/coach-context-146.test.js.

func TestShareOf(t *testing.T) {
	if got, want := ShareOf(core.Obj{}), (core.Obj{"records": true, "measurements": true, "health": false}); !reflect.DeepEqual(got, want) {
		t.Errorf("shareOf({}) = %v, want %v", got, want)
	}
	got := ShareOf(core.Obj{"coach": core.Obj{"share": core.Obj{"records": false, "health": true, "junk": 1.0}}})
	want := core.Obj{"records": false, "measurements": true, "health": true}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("shareOf = %v, want %v", got, want)
	}
	if len(DataCategories) != 5 || DataCategories[0] != "plan" || DataCategories[4] != "prefs" {
		t.Errorf("DATA_CATEGORIES = %v", DataCategories)
	}
}
