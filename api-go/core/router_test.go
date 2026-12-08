package core

import "testing"

// Expected values are node's `new URL(p, "http://x").pathname !== p` (server.js answers those 400).
func TestRewrittenMatchesWHATWG(t *testing.T) {
	for p, want := range map[string]bool{
		"/api/media/..%2Fstate-u1.json": false, "/api/media/../x": true, "/api/./x": true,
		"/api/%2E%2E/x": true, "/api/%2e/x": true, `/api\x`: true, "/api/%5Cx": false,
		"/api/a%00b": false, "/api/a{b": true, "/api/a\"b": true, "/api/a|b": false, "/api/a^b": true,
		"/api/a'b": false, "/api/.%2e/x": true, "/api/%2e./x": true, "/api/a.": false, "/api/...": false,
		"/api/x/..": true, "/api/x/.": true, "/api/a;b": false, "/api/a[b": false, "/api/a%7Bb": false,
		"/api/media/0123": false,
	} {
		if got := rewritten(p); got != want {
			t.Errorf("rewritten(%q) = %v, want %v", p, got, want)
		}
	}
}
