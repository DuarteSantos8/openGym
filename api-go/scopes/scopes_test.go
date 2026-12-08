package scopes

import (
	"testing"

	"app/core"
)

func TestCleanScopesCapsLevels(t *testing.T) {
	s := CleanScopes(core.Obj{"workouts": "apply", "photos": "apply", "notes": "suggest", "evil": "apply", "plans": "nonsense"})
	if len(s) != len(CategoryIDs) {
		t.Fatalf("want every category, got %v", s)
	}
	for _, id := range CategoryIDs {
		if _, ok := s[id]; !ok {
			t.Fatalf("missing %s in %v", id, s)
		}
	}
	if s["workouts"] != "apply" {
		t.Errorf("workouts: want apply, got %v", s["workouts"])
	}
	if s["photos"] != "view" {
		t.Errorf("photos are read only: want view, got %v", s["photos"])
	}
	if s["notes"] != "view" {
		t.Errorf("notes: want view, got %v", s["notes"])
	}
	if s["plans"] != "off" {
		t.Errorf("plans: want off, got %v", s["plans"])
	}
	if v := CleanScopes(core.Obj{"workouts": "apply"}, "view")["workouts"]; v != "view" {
		t.Errorf("cap view: want view, got %v", v)
	}
	if !SharesNothing(CleanScopes(core.Obj{})) {
		t.Error("an empty map shares nothing")
	}
	if SharesNothing(TrainerDefaults) {
		t.Error("the consent defaults share something")
	}
}

func TestLeadScopesPrefillAndNarrow(t *testing.T) {
	trainer := core.Obj{"metrics": "view", "workouts": "apply", "plans": "suggest", "photos": "off"}
	pre := LeadScopes("row", trainer, nil)
	if pre["workouts"] != "view" || pre["plans"] != "view" || pre["photos"] != "off" {
		t.Errorf("pre-fill capped at view: got %v", pre)
	}
	picked := LeadScopes("row", trainer, core.Obj{"workouts": "off", "photos": "view", "plans": "apply"})
	if picked["workouts"] != "off" {
		t.Errorf("deselected: want off, got %v", picked["workouts"])
	}
	if picked["photos"] != "off" {
		t.Errorf("never more than the trainer gets: want off, got %v", picked["photos"])
	}
	if picked["plans"] != "view" {
		t.Errorf("never more than view: want view, got %v", picked["plans"])
	}
	if v := LeadScopes("mirror", trainer, core.Obj{"workouts": "off"})["workouts"]; v != "view" {
		t.Errorf("mirror ignores the pick: want view, got %v", v)
	}
	if !SharesNothing(LeadScopes("none", trainer, nil)) {
		t.Error("none shares nothing")
	}
	if v := LeadScopes("row", nil, core.Obj{"bodyweight": "apply"})["bodyweight"]; v != "view" {
		t.Errorf("a gym joined without a trainer: want view, got %v", v)
	}
	if v := LeadScopes("row", nil, nil)["metrics"]; v != TrainerDefaults["metrics"] {
		t.Errorf("no pick falls back to the trainer defaults: want %v, got %v", TrainerDefaults["metrics"], v)
	}
	if LeadModeOf("bogus") != "row" || LeadModeOf("mirror") != "mirror" {
		t.Error("LeadModeOf: unknown modes are row")
	}
}
