package trainernotify

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"app/core"
)

// Port of api/test/trainer-copy.test.js: the embedded copy must equal what api/trainers/push-copy.js
// exports (that file is generated from the frontend packs by the api's own script).
func TestEmbeddedCopyMatchesJS(t *testing.T) {
	if _, err := os.Stat(filepath.Join("..", "..", "api", "trainers", "push-copy.js")); err != nil {
		t.Skip("no api/ next to api-go")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node not installed")
	}
	out, err := exec.Command("node", "gen.mjs", "--check").CombinedOutput()
	if err != nil {
		t.Fatalf("trainer-copy.json is out of date: %s (%v)", out, err)
	}
}

func TestTrainerPush(t *testing.T) {
	p := TrainerPush("en", "connected", []string{"Sam"}, nil)
	if got, want := core.Str(p, "title"), "Sam is now your trainer"; got != want {
		t.Errorf("title = %q, want %q", got, want)
	}
	if got, want := core.Str(p, "body"), "They see what you shared, nothing more. Change it any time in Trainer & gym."; got != want {
		t.Errorf("body = %q, want %q", got, want)
	}
	if got := core.Str(p, "tag"); got != "trainer-connected" {
		t.Errorf("tag = %q", got)
	}
	if got := core.Str(p, "url"); got != "#/settings/trainer" {
		t.Errorf("url = %q", got)
	}

	// A missing placeholder name becomes empty, like names[i] ?? ''.
	if got, want := core.Str(TrainerPush("en", "offer", []string{"Sam"}, nil), "title"), "Sam left "; got != want {
		t.Errorf("offer title = %q, want %q", got, want)
	}

	// A written body wins, cut to 180; an empty one uses the pack's line.
	if got := core.Str(TrainerPush("en", "comment", nil, strings.Repeat("a", 200)), "body"); len(got) != 180 {
		t.Errorf("body len = %d, want 180", len(got))
	}
	if got, want := core.Str(TrainerPush("en", "comment", nil, ""), "body"), ""; got != want {
		t.Errorf("empty body = %q, want %q", got, want)
	}
	if got, want := core.Str(TrainerPush("en", "suggest", nil, "look at this"), "body"), "look at this"; got != want {
		t.Errorf("body = %q, want %q", got, want)
	}
}

func TestTrainerPushFallsBack(t *testing.T) {
	// An unknown tag falls to its base tag; an unknown language and an unknown kind fall to en.
	pt := core.Str(TrainerPush("pt", "scopes", []string{"Sam"}, nil), "title")
	if got := core.Str(TrainerPush("pt-XX", "scopes", []string{"Sam"}, nil), "title"); got != pt {
		t.Errorf("pt-XX title = %q, want pt's %q", got, pt)
	}
	en := core.Str(TrainerPush("en", "scopes", []string{"Sam"}, nil), "title")
	if got := core.Str(TrainerPush("xx", "scopes", []string{"Sam"}, nil), "title"); got != en {
		t.Errorf("unknown language title = %q, want %q", got, en)
	}
	if p := TrainerPush("en", "nope", nil, nil); p != nil {
		t.Errorf("unknown kind = %v, want nil", p)
	}
}
