// Test-only decoding helpers: the fixtures read like the JS object literals they came from.
package coachkit

import (
	"reflect"
	"testing"

	"app/core"
)

func obj(t *testing.T, s string) core.Obj {
	t.Helper()
	var o core.Obj
	if err := core.Unmarshal([]byte(s), &o); err != nil {
		t.Fatalf("bad fixture %s: %v", s, err)
	}
	return o
}

func eq(t *testing.T, got, want any, what string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

func truth(t *testing.T, cond bool, what string) {
	t.Helper()
	if !cond {
		t.Fatalf("%s", what)
	}
}
