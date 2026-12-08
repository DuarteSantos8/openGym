/* Provenance: one shape for trainer and library copies, cleaned the same way wherever it is
 * written. Ported from the origin case of api/test/trainers-core.test.js.
 */
package origin

import (
	"reflect"
	"strings"
	"testing"
)

func TestCleanOrigin(t *testing.T) {
	t.Run("one shape for trainer and library copies, cleaned", func(t *testing.T) {
		if o := CleanOrigin(map[string]any{"kind": "sideload", "id": "x"}); o != nil {
			t.Errorf("an unknown kind was kept: %v", o)
		}
		if o := CleanOrigin(map[string]any{"kind": "library"}); o != nil {
			t.Errorf("an origin without an id was kept: %v", o)
		}
		if o := CleanOrigin(nil); o != nil {
			t.Errorf("nil was kept: %v", o)
		}
		o := CleanOrigin(map[string]any{
			"kind": "library", "id": "s_abc", "sourceId": "r1", "version": float64(3),
			"by": "Anna\u202e", "at": float64(5), "server": "https://gym.example", "extra": float64(1),
		})
		want := map[string]any{
			"kind": "library", "id": "s_abc", "by": "Anna", "at": float64(5),
			"sourceId": "r1", "version": float64(3), "server": "https://gym.example",
		}
		if !reflect.DeepEqual(o, want) {
			t.Errorf("origin = %v, want %v", o, want)
		}
		if o := CleanOrigin(map[string]any{"kind": "trainer", "id": "u1", "server": "javascript:alert(1)"}); o["server"] != nil {
			t.Errorf("a javascript: server was kept: %v", o["server"])
		}
		if at := OriginFor(OriginInput{Kind: "trainer", ID: "u1", By: "Marco", Now: 9}); at["at"] != float64(9) {
			t.Errorf("at = %v", at["at"])
		}
	})

	// The exact characters the JS str() strips, and the lengths it cuts to.
	t.Run("the control and bidi ranges, and the limits", func(t *testing.T) {
		for _, r := range []rune{0, 0x1f, 0x7f, 0x202a, 0x202e, 0x2066, 0x2069} {
			in := "a" + string(r) + "b"
			if got := str(in, 10); got != "ab" {
				t.Errorf("str(%q) = %q", in, got)
			}
		}
		for _, r := range []rune{0x20, 0x21, 0x7e, 0x80, 0x2029, 0x202f, 0x2065, 0x206a, 0x00e9} {
			in := "a" + string(r) + "b"
			if got := str(in, 10); got != in {
				t.Errorf("str(%q) = %q, want it kept", in, got)
			}
		}
		if got := str(strings.Repeat("x", 70), 64); len(got) != 64 {
			t.Errorf("id limit: %d characters", len(got))
		}
		if got := str(strings.Repeat("x", 70), 60); len(got) != 60 {
			t.Errorf("by limit: %d characters", len(got))
		}
		if got := str(float64(5), 10); got != "" {
			t.Errorf("a number became %q", got)
		}
	})

	t.Run("at, version and server are checked, not coerced", func(t *testing.T) {
		base := map[string]any{"kind": "trainer", "id": "u1"}
		for _, at := range []any{float64(0), float64(-1), "5", nil, true} {
			base["at"] = at
			if got := CleanOrigin(base)["at"]; got != float64(0) {
				t.Errorf("at %v became %v", at, got)
			}
		}
		base["at"] = float64(5.9)
		if got := CleanOrigin(base)["at"]; got != float64(5) {
			t.Errorf("at 5.9 became %v", got)
		}
		for _, v := range []any{float64(0), float64(2.5), "3", nil} {
			base["version"] = v
			if got, ok := CleanOrigin(base)["version"]; ok {
				t.Errorf("version %v was kept as %v", v, got)
			}
		}
		base["version"] = float64(3)
		if got := CleanOrigin(base)["version"]; got != float64(3) {
			t.Errorf("version 3 became %v", got)
		}
		// A server must start with http(s):// and a host. The test is only a prefix one, as in the JS,
		// so a URL with a space later in it still passes.
		for _, s := range []string{"https://gym.example/x", "HTTP://gym.example", "http://a", "https://a b", "https://a\u00a0b"} {
			base["server"] = s
			if got := CleanOrigin(base)["server"]; got != s {
				t.Errorf("server %q became %v", s, got)
			}
		}
		for _, s := range []string{"", "/api", "https://", "https:/gym.example", " http://a", "ftp://a", "javascript:alert(1)"} {
			base["server"] = s
			if got, ok := CleanOrigin(base)["server"]; ok {
				t.Errorf("server %q was kept as %v", s, got)
			}
		}
		long := "https://" + strings.Repeat("x", 300)
		if got := CleanOrigin(map[string]any{"kind": "trainer", "id": "u1", "server": long})["server"]; got != long[:200] {
			t.Errorf("server cut: %v", got)
		}
	})
}
