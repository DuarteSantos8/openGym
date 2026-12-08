package coachpayload

import (
	"testing"

	"app/coachlib"
	"app/core"
)

// Machines per gym (#923): an equipment profile may list the machine kinds it has. With the app
// filtering by it, the Coach is told which kinds there are. The slice and validator halves live
// in coachlib and validate; the payload half is pinned here.

func gymState(machines core.Arr) core.Obj {
	prof := core.Obj{"id": "g", "name": "Gym", "equipment": core.Arr{"leverage machine", "sled machine", "dumbbell"}}
	if machines != nil {
		prof["machines"] = machines
	}
	return core.Obj{"equipFilterOn": true, "activeEquipId": "g", "equipProfiles": core.Arr{prof}}
}

func TestThePayloadNamesTheKinds(t *testing.T) {
	S := sampleState(gymState(core.Arr{"leg-press"}))
	obj(S["coach"])["profile"] = core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{}}
	p := buildOK(t, S, Options{Kind: "create"})
	eq(t, p["machines"], []string{"leg-press"})
	plain := sampleState(gymState(nil))
	obj(plain["coach"])["profile"] = core.Obj{"goal": "muscle", "daysPerWeek": 3.0, "equipment": core.Arr{}}
	absent(t, buildOK(t, plain, Options{Kind: "create"}), "machines")
}

func TestTheGymMachinesListOnlyWhileTheAppFiltersByIt(t *testing.T) {
	eq(t, coachlib.GymMachines(gymState(core.Arr{"leg-press"})), []string{"leg-press"})
	off := gymState(core.Arr{"leg-press"})
	off["equipFilterOn"] = false
	if got := coachlib.GymMachines(off); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
	if got := coachlib.GymMachines(gymState(core.Arr{})); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
}
