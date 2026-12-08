package nudgecopy

import (
	"os/exec"
	"strings"
	"testing"
)

// gen.mjs writes copy.json from api/nudge-copy.js and checks the api copy still matches the
// frontend strings; this is the JS nudge-copy.test.js run from Go.
func TestCopyMatchesAPI(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	if out, err := exec.Command(node, "gen.mjs", "--check").CombinedOutput(); err != nil {
		t.Fatalf("copy.json is out of date (go generate ./nudgecopy): %v\n%s", err, out)
	}
}

func TestEveryLanguageHasEveryTone(t *testing.T) {
	for lang, tones := range copyByLang {
		for _, tone := range NudgeTones {
			c, ok := tones[tone]
			if !ok {
				t.Fatalf("%s: no %s tone", lang, tone)
			}
			if c.Title == "" || len(c.Lines) != 4 {
				t.Fatalf("%s/%s: title %q, %d lines", lang, tone, c.Title, len(c.Lines))
			}
			for _, l := range c.Lines {
				if l == "" {
					t.Fatalf("%s/%s: empty line", lang, tone)
				}
			}
		}
	}
	if got := len(Copy("en")); got != len(NudgeTones) {
		t.Fatalf("en has %d tones, want %d", got, len(NudgeTones))
	}
}

func TestLookupFallsBack(t *testing.T) {
	if Copy("xx")["friendly"].Title != Copy("en")["friendly"].Title {
		t.Fatal("an unknown language should read English")
	}
	if ToneFor("xx", "mean").Title != Copy("en")["friendly"].Title {
		t.Fatal("an unknown tone should read friendly")
	}
	if ToneFor("en", "drill").Title != copyByLang["en"]["drill"].Title {
		t.Fatal("a known tone should pass through")
	}
	if Copy("de")["friendly"].Title != "Alles okay?" {
		t.Fatalf("de title %q", Copy("de")["friendly"].Title)
	}
}

func TestDeCHWritesSS(t *testing.T) {
	for tone, c := range Copy("de-CH") {
		if strings.Contains(c.Title, "ß") {
			t.Fatalf("de-CH/%s title keeps ß: %q", tone, c.Title)
		}
		for _, l := range c.Lines {
			if strings.Contains(l, "ß") {
				t.Fatalf("de-CH/%s line keeps ß: %q", tone, l)
			}
		}
	}
}
