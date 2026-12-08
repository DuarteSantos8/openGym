package services

import "testing"

func TestShareLogDays(t *testing.T) {
	for raw, want := range map[string]int{"": 365, "30": 30, "0": -1, "-5": -1, "abc": -1, "  ": -1} {
		if got := shareLogDays(raw); got != want {
			t.Errorf("shareLogDays(%q) = %d, want %d", raw, got, want)
		}
	}
}
