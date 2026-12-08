/* The consent texts and records: a version and a stable hash of the canonical text, on every
 * record, next to the language it was read in. Ported from the consent case of
 * api/test/trainers-core.test.js.
 */
package consent

import (
	"regexp"
	"strings"
	"testing"

	"app/core"
)

var hashRE = regexp.MustCompile(`^[0-9a-f]{64}$`)

func TestConsent(t *testing.T) {
	t.Run("current text has a version and a stable hash, records carry both", func(t *testing.T) {
		for _, k := range Kinds {
			c := CurrentConsent(k)
			if c == nil {
				t.Fatalf("%s: no consent text", k)
			}
			if v := core.Num(c, "v"); v < 1 {
				t.Errorf("%s: v = %v", k, v)
			}
			if h := core.Str(c, "hash"); !hashRE.MatchString(h) {
				t.Errorf("%s: hash = %q", k, h)
			}
			if text := core.Str(c, "text"); len(text) <= 40 {
				t.Errorf("%s: text is %d characters", k, len(text))
			}
			if CurrentConsent(k)["hash"] != c["hash"] {
				t.Errorf("%s: the hash is not stable", k)
			}
			if strings.Contains(core.Str(c, "text"), "\u2014") {
				t.Errorf("%s: text has an em dash", k)
			}
		}

		cur := CurrentConsent("trainer")
		if !ConsentCurrent("trainer", core.Obj{"v": cur["v"], "hash": cur["hash"]}) {
			t.Error("the current text was refused")
		}
		if ConsentCurrent("trainer", core.Obj{"v": cur["v"], "hash": "x"}) {
			t.Error("a wrong hash was accepted")
		}
		if ConsentCurrent("trainer", nil) {
			t.Error("a nil consent was accepted")
		}
		if ConsentCurrent("library", core.Obj{"v": cur["v"], "hash": cur["hash"]}) {
			t.Error("a hash belongs to one kind")
		}
		if ConsentCurrent("nope", core.Obj{"v": 1}) {
			t.Error("an unknown kind was accepted")
		}

		r := ConsentRecord(RecordInput{Kind: "trainer", MemberID: "m", SubjectID: "g",
			Scopes: core.Obj{"workouts": "view"}, Lang: "de", Now: 5})
		if r["v"] != cur["v"] || r["hash"] != cur["hash"] || core.Str(r, "lang") != "de" || core.Num(r, "at") != 5 {
			t.Errorf("record = %v", r)
		}
		if !regexp.MustCompile(`^c_[A-Za-z0-9_-]{12}$`).MatchString(core.Str(r, "id")) {
			t.Errorf("id = %q", core.Str(r, "id"))
		}
		if revoked, ok := r["revokedAt"]; !ok || revoked != nil {
			t.Error("revokedAt is not null")
		}
		if scopes := core.Sub(r, "scopes"); core.Str(scopes, "workouts") != "view" {
			t.Errorf("scopes = %v", r["scopes"])
		}
		if _, ok := ConsentRecord(RecordInput{Kind: "trainer", MemberID: "m", SubjectID: "g"})["scopes"]; ok {
			t.Error("a record without scopes grew some")
		}
		if lang := ConsentRecord(RecordInput{Kind: "trainer", MemberID: "m", SubjectID: "g", Lang: "<script>"}); core.Str(lang, "lang") != "en" {
			t.Errorf("lang = %q", core.Str(lang, "lang"))
		}
		if lang := ConsentRecord(RecordInput{Kind: "trainer", MemberID: "m", SubjectID: "g", Lang: "pt-BR"}); core.Str(lang, "lang") != "pt-BR" {
			t.Errorf("lang = %q", core.Str(lang, "lang"))
		}
	})

	// The hashes api/consent.js computes for these exact words. Pinned so a changed text or version
	// is caught here: records already written carry the old hash.
	t.Run("hashes match the ones the Node module writes", func(t *testing.T) {
		want := map[string]string{
			"trainer": "bbf4b57a69dfbc9d3f1e1b4b6bf23632d242f27008539b974d83fa6b714a8677",
			"lead":    "c26e318da21c578d9197894a137d5ce8a1d6fe9d273138144904695b3538a5a6",
			"library": "3d9ee11c7db462b321beac7acd6e93ae8ea29b14e9669f51e6c8c7a02491c5a8",
		}
		for _, k := range Kinds {
			if got := core.Str(CurrentConsent(k), "hash"); got != want[k] {
				t.Errorf("%s: hash = %s, want %s", k, got, want[k])
			}
		}
	})
}
