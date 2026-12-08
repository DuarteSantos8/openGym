package core

import (
	"math"
	"testing"
)

// Expected values are node's String(n).
func TestJSNumber(t *testing.T) {
	for _, c := range []struct {
		n    float64
		want string
	}{
		{0, "0"}, {math.Copysign(0, -1), "0"}, {1, "1"}, {-2.5, "-2.5"}, {0.1, "0.1"},
		{0.00001, "0.00001"}, {0.000001, "0.000001"}, {1e-7, "1e-7"}, {-1.5e-10, "-1.5e-10"},
		{123456789012, "123456789012"}, {1e21, "1e+21"}, {1.5e22, "1.5e+22"},
		{9007199254740992, "9007199254740992"}, {0.30000000000000004, "0.30000000000000004"},
	} {
		if got := JSNumber(c.n); got != c.want {
			t.Errorf("JSNumber(%v) = %q, want %q", c.n, got, c.want)
		}
	}
}

func TestJSLenSlice(t *testing.T) {
	s := "a😀b" // 😀 is two UTF-16 units, as in JS
	if JSLen(s) != 4 || JSSlice(s, 2) != "a" || JSSlice(s, 3) != "a😀" || JSSlice(s, 2) != "a" || JSSlice(s, 9) != s || JSSlice(s, 0) != "" {
		t.Fatal(JSLen(s), JSSlice(s, 2), JSSlice(s, 3))
	}
}

func TestTruthyOfAMissingObject(t *testing.T) {
	if Truthy(Sub(Obj{}, "x")) || Truthy(Arr(nil)) || !Truthy(Obj{}) || !Truthy(Arr{}) {
		t.Fatal("a missing object or list is falsy; an empty one is truthy")
	}
}
