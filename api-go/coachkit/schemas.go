// JSON schemas for the answer shapes, handed to providers that can enforce a schema while
// decoding (Ollama/llama.cpp grammar sampling, LM Studio, vLLM, OpenAI json_schema).
//
// Deliberately flat: no $ref, no anyOf/oneOf, no additionalProperties tricks. llama.cpp's
// grammar converter has a history of choking on those (ollama#8444, #8063). The schema guarantees
// shape so a small model cannot ramble; validate.js remains the only judge of whether the
// contents are safe to act on. Fields that may hold any JSON value (before, after) say so with a
// type union, which the grammar converter does support.
package coachkit

import "app/core"

func anySchema() core.Obj {
	return core.Obj{"type": core.Arr{"number", "string", "boolean", "object", "array", "null"}}
}

func str() core.Obj { return core.Obj{"type": "string"} }

func stringsSchema() core.Obj { return core.Obj{"type": "array", "items": str()} }

func integer() core.Obj { return core.Obj{"type": "integer"} }

// ReviewSchema is the review answer: a reading and a list of changes.
func reviewSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"coach_contract": integer(),
			"nochange":       core.Obj{"type": "boolean"},
			"reading":        str(),
			"summary":        str(),
			"evidence": core.Obj{
				"type":       "object",
				"properties": core.Obj{"from": str(), "to": str(), "sessions": integer()},
			},
			"changes": core.Obj{
				"type": "array",
				"items": core.Obj{
					"type": "object",
					"properties": core.Obj{
						"id":   str(),
						"type": str(),
						"target": core.Obj{
							"type":       "object",
							"properties": core.Obj{"routineId": str(), "exId": str(), "weekday": integer(), "programmeId": str()},
						},
						"before": anySchema(),
						"after":  anySchema(),
						"why":    str(),
					},
					"required": core.Arr{"type", "why"},
				},
			},
			"notes": stringsSchema(),
		},
		"required": core.Arr{"coach_contract"},
	}
}

func exSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"id": str(), "sets": integer(), "mode": str(),
			"reps": integer(), "sec": integer(),
			"min": integer(), "speed": core.Obj{"type": "number"},
			"weight": core.Obj{"type": "number"}, "prog": str(), "inc": core.Obj{"type": "number"},
			"repsMin": integer(), "repsMax": integer(),
			"bodyweight": core.Obj{"type": "boolean"}, "side": core.Obj{"type": "boolean"},
			"sg": str(), "why": str(), "position": integer(),
			// A tip to keep in mind while doing it, and up to three library ids to do instead when
			// the machine is taken (#1003). Both kept with the routine; why is for the review screen.
			"note": str(), "subs": core.Obj{"type": "array", "maxItems": 3, "items": str()},
		},
		"required": core.Arr{"id", "sets"},
	}
}

// The week, spelled out day by day.
//
// It used to be a bare `{ type: 'object' }`, and that is a schema a constrained decoder can only
// answer with `{}`: a key may not appear unless `properties` declares it. So every weekday is
// declared and all seven are required: `{}` is no longer representable, and a day with no
// training says so with "rest" (validate.js skips it). The value of a training day stays one
// routine id, the same map payload.js reads.
//
// additionalProperties is stated here rather than left to strictSchema() because these keys are
// data, not a fixed field list: a decoder free to add keys also adds "7".
func weekSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"0": str(), "1": str(), "2": str(), "3": str(), "4": str(), "5": str(), "6": str(),
		},
		"required":             core.Arr{"0", "1", "2", "3", "4", "5", "6"},
		"additionalProperties": false,
	}
}

// CreateSchema is the plan answer. `week` and `routines[].id` are required, not optional: the week
// is the only thing that says which day trains which routine, and it points at a routine by id.
func createSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"coach_contract": integer(),
			"name":           str(),
			"summary":        str(),
			"basedOn":        str(),
			"week":           weekSchema(),
			// The caps are the validator's own (MAX_ROUTINES, MAX_EX_PER_ROUTINE), stated here as
			// well because "1-7 routines, each 3-12 exercises" in create.md is only a request.
			"routines": core.Obj{
				"type":     "array",
				"maxItems": 7,
				"items": core.Obj{
					"type": "object",
					"properties": core.Obj{
						"id": str(), "name": str(), "emoji": str(), "prog": str(), "why": str(),
						"ex": core.Obj{"type": "array", "maxItems": 20, "items": exSchema()},
					},
					"required": core.Arr{"id", "name", "ex"},
				},
			},
			"customEx": core.Obj{
				"type": "array",
				"items": core.Obj{
					"type":       "object",
					"properties": core.Obj{"id": str(), "n": str(), "bp": str(), "desc": str(), "eq": str(), "primaries": stringsSchema(), "secondaries": stringsSchema(), "aliases": stringsSchema()},
					"required":   core.Arr{"id", "n"},
				},
			},
		},
		"required": core.Arr{"coach_contract", "week", "routines"},
	}
}

// DebriefSchema reads one logged workout.
func debriefSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"coach_contract": integer(),
			"summary":        str(),
			"score":          integer(),
			"highlights":     stringsSchema(),
			"watch":          stringsSchema(),
			"nextTime":       stringsSchema(),
		},
		"required": core.Arr{"coach_contract", "summary", "score"},
	}
}

// A question in the chat: a plain-text answer, and optionally actions the person confirms in the
// app (core/ask-actions.js). Flat items, scalar fields, so strict-schema gateways can write them.
func askItem() core.Obj {
	return core.Obj{
		"type":       "object",
		"properties": core.Obj{"id": str(), "sets": integer(), "reps": integer(), "sec": integer(), "weight": core.Obj{"type": "number"}},
		"required":   core.Arr{"id"},
	}
}

func askSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"coach_contract": integer(),
			"answer":         str(),
			"actions": core.Obj{
				"type":     "array",
				"maxItems": 8,
				"items": core.Obj{
					"type": "object",
					"properties": core.Obj{
						"type": core.Obj{"type": "string", "enum": core.Arr{"routine", "schedule", "swap", "target", "workout", "start", "note", "exercise", "show", "import"}},
						"name": str(), "routineId": str(), "exId": str(), "to": str(), "libraryId": str(), "text": str(), "why": str(), "bp": str(), "mode": str(),
						"day": integer(), "sets": integer(), "reps": integer(), "sec": integer(),
						"items": core.Obj{"type": "array", "maxItems": 14, "items": askItem()},
					},
					"required": core.Arr{"type"},
				},
			},
		},
		"required": core.Arr{"coach_contract", "answer"},
	}
}

// A change to the workout running now (the `adapt` job). Every field flat and scalar, so a
// provider that closes every object for a strict schema (#804) can still write all of them.
func adaptSchema() core.Obj {
	return core.Obj{
		"type": "object",
		"properties": core.Obj{
			"coach_contract": integer(),
			"nochange":       core.Obj{"type": "boolean"},
			"reading":        str(),
			"summary":        str(),
			"changes": core.Obj{
				"type":     "array",
				"maxItems": 6,
				"items": core.Obj{
					"type": "object",
					"properties": core.Obj{
						"type": str(), "entry": integer(), "exId": str(), "to": str(),
						"sets": integer(), "reps": integer(), "sec": integer(), "weight": core.Obj{"type": "number"}, "pct": integer(), "rest": integer(), "place": str(),
						"why": str(),
					},
					"required": core.Arr{"type", "why"},
				},
			},
		},
		"required": core.Arr{"coach_contract"},
	}
}

// The answer shapes, one per task. Cloned through JSON so every number is a decoded JSON number
// (as Node holds it) and no caller's mutation reaches another schema.
var (
	ReviewSchema  = core.Clone(reviewSchema())
	CreateSchema  = core.Clone(createSchema())
	DebriefSchema = core.Clone(debriefSchema())
	AskSchema     = core.Clone(askSchema())
	AdaptSchema   = core.Clone(adaptSchema())
)

// Schemas is core/schemas.js SCHEMAS: the task name to its shape. refine reuses create's.
func Schemas() core.Obj {
	return core.Obj{
		"review": ReviewSchema, "create": CreateSchema, "refine": CreateSchema,
		"debrief": DebriefSchema, "ask": AskSchema, "adapt": AdaptSchema,
	}
}
