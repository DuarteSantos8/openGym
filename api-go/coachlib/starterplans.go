package coachlib

// The starter plans as data, shared by the app's plan chooser (frontend/src/lib/starter.js) and the
// Coach's routines library, so both offer exactly the same plans.
//
// The key is what a plan's schedule points at, so a weekday never depends on the position of a
// routine in the array. Names stay canonical English: they become ordinary user routines, which
// are not translated.

// StarterEx is one exercise of a starter routine: [exerciseId, sets, reps], or, for a timed
// exercise (a plank, a hang), [exerciseId, sets, seconds, 'time'] (#964).
type StarterEx struct {
	ID     string
	Sets   float64
	Amount float64
	Mode   string // "" for reps, "time" for seconds
}

// StarterRoutine is [key, name, glyph, ex]: the key its plan's schedule points at.
type StarterRoutine struct {
	Key   string
	Name  string
	Glyph string
	Ex    []StarterEx
}

// StarterDay is [weekday, routineKey]. Weekday is a DAYN index, so 1 is Monday. Fixed weeks only:
// every plan repeats the same seven days, which is all the weekly plan model can represent.
type StarterDay struct {
	Day int
	Key string
}

// StarterPlan is one starter plan.
type StarterPlan struct {
	Routines []StarterRoutine
	Schedule []StarterDay
}

func reps(id string, sets, n float64) StarterEx { return StarterEx{ID: id, Sets: sets, Amount: n} }

func timed(id string, sets, sec float64) StarterEx {
	return StarterEx{ID: id, Sets: sets, Amount: sec, Mode: "time"}
}

func routine(key, name, glyph string, ex ...StarterEx) StarterRoutine {
	return StarterRoutine{Key: key, Name: name, Glyph: glyph, Ex: ex}
}

// StarterPlans is STARTER_PLANS, in the chooser's order (StarterPlanKeys).
var StarterPlans = map[string]StarterPlan{
	"ppl": {Routines: []StarterRoutine{
		routine("push", "Push Day", "barbell",
			reps("0025", 4, 8), reps("0047", 3, 10), reps("0426", 3, 10), reps("0334", 3, 12), reps("0241", 3, 12), reps("0251", 3, 10)),
		routine("pull", "Pull Day", "pullup",
			reps("2330", 4, 10), reps("0027", 4, 8), reps("1323", 3, 10), reps("0031", 3, 10), reps("0313", 3, 12)),
		routine("legs", "Leg Day", "legs",
			reps("0043", 4, 8), reps("0085", 3, 10), reps("0739", 3, 12), reps("0585", 3, 12), reps("0586", 3, 12), reps("0605", 4, 15)),
	}, Schedule: []StarterDay{{1, "push"}, {3, "pull"}, {5, "legs"}}},

	"upper-lower": {Routines: []StarterRoutine{
		routine("upper-a", "Upper A", "barbell",
			reps("0025", 3, 8), reps("2330", 3, 10), reps("0047", 2, 10), reps("1323", 2, 10), reps("0334", 2, 12), reps("0241", 2, 12), reps("0031", 2, 12)),
		routine("lower-a", "Lower A", "legs",
			reps("0043", 3, 8), reps("0085", 3, 8), reps("0739", 2, 10), reps("0586", 2, 12), reps("0605", 3, 15)),
		routine("upper-b", "Upper B", "barbell",
			reps("0047", 3, 8), reps("0027", 3, 8), reps("0426", 2, 10), reps("2330", 2, 10), reps("0334", 2, 12), reps("0241", 2, 12), reps("0313", 2, 12)),
		routine("lower-b", "Lower B", "legs",
			reps("0739", 3, 10), reps("0085", 2, 10), reps("0585", 2, 12), reps("0586", 3, 12), reps("0605", 3, 15)),
	}, Schedule: []StarterDay{{1, "upper-a"}, {2, "lower-a"}, {4, "upper-b"}, {5, "lower-b"}}},

	"full-body": {Routines: []StarterRoutine{
		routine("fb-a", "Full Body A", "figureStrength",
			reps("0043", 3, 8), reps("0025", 3, 8), reps("2330", 3, 10), reps("0586", 3, 12), reps("0334", 2, 12), reps("0031", 2, 12)),
		routine("fb-b", "Full Body B", "figureStrength",
			reps("0085", 3, 8), reps("0047", 3, 10), reps("1323", 3, 10), reps("0585", 3, 12), reps("0334", 2, 12), reps("0241", 2, 12)),
		routine("fb-c", "Full Body C", "figureStrength",
			reps("0739", 3, 10), reps("0025", 2, 10), reps("0027", 3, 10), reps("0426", 2, 10), reps("0586", 3, 12), reps("0605", 3, 15)),
	}, Schedule: []StarterDay{{1, "fb-a"}, {3, "fb-b"}, {5, "fb-c"}}},

	"5x5": {Routines: []StarterRoutine{
		routine("5x5-a", "5×5 A", "barbell", reps("0043", 5, 5), reps("0025", 5, 5), reps("0027", 5, 5)),
		routine("5x5-b", "5×5 B", "barbell", reps("0085", 5, 5), reps("0426", 5, 5), reps("2330", 5, 5)),
		routine("5x5-c", "5×5 C", "barbell", reps("0739", 5, 5), reps("0047", 5, 5), reps("1323", 5, 5)),
	}, Schedule: []StarterDay{{1, "5x5-a"}, {3, "5x5-b"}, {5, "5x5-c"}}},

	// Away from the gym (1.4.5): no kit, a pair of dumbbells, a set of bands, a hotel room. Two
	// routines each, taken in turns, so a short week still covers the whole body.
	"home-bw": {Routines: []StarterRoutine{
		routine("home-a", "Bodyweight A", "figureStrength",
			reps("0662", 3, 10), reps("1197", 3, 15), reps("3381", 3, 8), reps("2471", 3, 15), timed("0463", 3, 40)),
		routine("home-b", "Bodyweight B", "figureStrength",
			reps("2921", 3, 8), reps("0781", 3, 10), reps("0815", 3, 10), reps("0726", 3, 10), timed("0715", 3, 30)),
	}, Schedule: []StarterDay{{1, "home-a"}, {3, "home-b"}, {5, "home-a"}}},

	"dumbbells": {Routines: []StarterRoutine{
		routine("db-a", "Dumbbells A", "dumbbell",
			reps("1760", 3, 10), reps("2982", 3, 10), reps("0293", 3, 10), reps("0426", 3, 10), reps("0294", 2, 12)),
		routine("db-b", "Dumbbells B", "dumbbell",
			reps("1459", 3, 10), reps("2960", 3, 10), reps("4742", 3, 12), reps("0293", 3, 10), reps("0334", 3, 12), reps("0313", 2, 12)),
	}, Schedule: []StarterDay{{1, "db-a"}, {3, "db-b"}, {5, "db-a"}}},

	"bands": {Routines: []StarterRoutine{
		routine("band-a", "Bands A", "figureStrength",
			reps("1004", 3, 15), reps("0915", 3, 10), reps("3896", 3, 12), reps("0997", 3, 12), reps("4063", 2, 15)),
		routine("band-b", "Bands B", "figureStrength",
			reps("4618", 3, 12), reps("0909", 3, 10), reps("0905", 3, 12), reps("1503", 3, 15), reps("4143", 2, 15)),
	}, Schedule: []StarterDay{{1, "band-a"}, {3, "band-b"}, {5, "band-a"}}},

	"hotel": {Routines: []StarterRoutine{
		routine("hotel", "Hotel room", "figureStrength",
			reps("0662", 3, 12), reps("1197", 3, 20), reps("3387", 3, 10), reps("0781", 3, 10), reps("2471", 3, 15), timed("0463", 3, 45)),
	}, Schedule: []StarterDay{{2, "hotel"}, {4, "hotel"}}},
}

// StarterPlanKeys is STARTER_PLANS' own order (a Go map has none).
var StarterPlanKeys = []string{"ppl", "upper-lower", "full-body", "5x5", "home-bw", "dumbbells", "bands", "hotel"}

// AwayPlans is AWAY_PLANS: what a plan needs, for the chooser's "Away from the gym" group
// (sheets.jsx StarterPlanChooser).
var AwayPlans = []string{"home-bw", "dumbbells", "bands", "hotel"}
