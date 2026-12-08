// Package pushmessages is the text of every notification the server sends: rest timer, test,
// day reminder and the missed-workout nudge, ported from api/push-messages.js.
//
// The phones and the service worker read these three fields and nothing else, so they must stay
// exactly as the JS wrote them. The nudge copy comes from nudgecopy (generated from the frontend
// packs); the strings here predate that and fall back to English.
package pushmessages

import (
	"regexp"
	"strings"

	"app/core"
	"app/nudge"
	"app/nudgecopy"
)

// Push is the notification payload; JSON.stringify(payload) in server.js sendPush.
type Push struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Tag   string `json:"tag"`
}

type copySet struct {
	restTitle        string
	restBody         string
	testBody         string
	dayFallbackTitle string
	dayRoutineSuffix string
	dayBody          string
}

var copyByLang = map[string]copySet{
	"en": {
		restTitle:        "Rest over 💪",
		restBody:         "Time for your next set.",
		testBody:         "Test notification ✅ This is what alerts look like.",
		dayFallbackTitle: "Workout planned today",
		dayRoutineSuffix: "today",
		dayBody:          "It's on your plan. Let's go 💪",
	},
	"pt-BR": {
		restTitle:        "Descanso terminado 💪",
		restBody:         "Hora da próxima série.",
		testBody:         "Notificação de teste ✅ É assim que os alertas aparecem.",
		dayFallbackTitle: "Treino planejado para hoje",
		dayRoutineSuffix: "hoje",
		dayBody:          "Está no seu plano. Bora treinar 💪",
	},
	"id": {
		restTitle:        "Istirahat selesai 💪",
		restBody:         "Saatnya set berikutnya.",
		testBody:         "Notifikasi uji coba ✅ Begini tampilan notifikasinya.",
		dayFallbackTitle: "Jadwal latihan hari ini",
		dayRoutineSuffix: "hari ini",
		dayBody:          "Sudah ada di jadwalmu. Ayo mulai latihan 💪",
	},
	"cs": {
		restTitle:        "Pauza skončila 💪",
		restBody:         "Čas na další sérii.",
		testBody:         "Testovací oznámení ✅ Takhle vypadají upozornění.",
		dayFallbackTitle: "Dnes máš v plánu trénink",
		dayRoutineSuffix: "dnes",
		dayBody:          "Je to v plánu. Jdeme na to 💪",
	},
}

func copyFor(lang string) copySet {
	if c, ok := copyByLang[lang]; ok {
		return c
	}
	return copyByLang["en"]
}

// A routine's `emoji` field held a literal emoji until the glyph redesign; since then it holds an
// icon key ('dumbbell', 'figureRun') that the app renders as an SVG. A push notification has no
// SVG to render, so an unmapped key reaches the phone as its own name — "dumbbell Push today".
// Keys are ASCII and emoji are not, so anything ASCII is looked up here (falling back rather than
// printing a word), and anything else is already an emoji and passes through.
// Mirrors frontend/src/lib/glyphs.js: glyphEmoji is the full set the picker offers.
const defaultEmoji = "🏋️"

var glyphEmoji = map[string]string{
	"figureStrength": "🏋️", "arm": "💪", "abs": "💥", "legs": "🦵", "pullup": "🧗",
	"dumbbell": "🏋️", "barbell": "🏋️", "kettlebell": "🏋️", "plate": "🏋️", "machine": "🏋️",
	"figureRun": "🏃", "bike": "🚴", "swim": "🏊", "boxing": "🥊", "timer": "⏱️",
	"stretch": "🤸", "moon": "🌙", "heart": "❤️", "flame": "🔥", "bolt": "⚡",
}

// RoutineEmoji renders an `emoji` field the way a notification must: a glyph key as its emoji, a
// literal emoji unchanged, anything else (including nothing) as the default.
func RoutineEmoji(value any) string {
	s, _ := value.(string)
	if s == "" {
		return defaultEmoji
	}
	if !asciiLetters(s) {
		return s
	}
	if e, ok := glyphEmoji[s]; ok {
		return e
	}
	return defaultEmoji
}

// RestTimerPush is the end of a rest. `next` is the set waiting ("Bench press, 80 kg × 8"),
// already in the person's language from the app; without one the body says it in general words.
func RestTimerPush(lang string, next any) Push {
	c := copyFor(lang)
	line := CleanNext(next)
	if line == "" {
		line = c.restBody
	}
	return Push{Title: c.restTitle, Body: line, Tag: "rest-timer"}
}

var (
	// What a client may put in the body: no control characters, no bidi overrides.
	stripNextRe = regexp.MustCompile("[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]")
	// JS \s: the whitespace and line terminators a rest body may carry.
	spaceNextRe = regexp.MustCompile("[\\t-\\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+")
)

// CleanNext is one line of plain text, at most 120 characters.
func CleanNext(v any) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	s = stripNextRe.ReplaceAllString(s, " ")
	s = strings.Trim(spaceNextRe.ReplaceAllString(s, " "), " ")
	return core.JSSlice(s, 120)
}

// TestPush is the notification the Settings button sends.
func TestPush(lang string) Push {
	return Push{Title: "openGym", Body: copyFor(lang).testBody, Tag: "test"}
}

// DayReminderPush is the reminder for a planned workout; a nil routine means none is planned.
func DayReminderPush(lang string, routine core.Obj) Push {
	c := copyFor(lang)
	if routine == nil {
		return Push{Title: c.dayFallbackTitle, Body: c.dayBody, Tag: "day-reminder"}
	}
	title := RoutineEmoji(routine["emoji"]) + " " + core.Str(routine, "name") + " " + c.dayRoutineSuffix
	return Push{Title: title, Body: c.dayBody, Tag: "day-reminder"}
}

// NudgePush is the missed-workout nudge. Its copy comes from nudgecopy (de-CH is de with ß as ss,
// as in the frontend's DERIVED_LOCALES); the line rotates by date, so a day keeps its line.
func NudgePush(lang, tone string, routine core.Obj, iso string) Push {
	c := nudgecopy.ToneFor(lang, tone)
	line := c.Lines[nudge.LineIndex(iso, len(c.Lines))]
	name := core.Str(routine, "name")
	if name == "" {
		name = "openGym"
	}
	// A function replacer in JS, so a name with $ patterns lands literally.
	return Push{Title: c.Title, Body: strings.Replace(line, "{0}", name, 1), Tag: "nudge"}
}

// asciiLetters is /^[A-Za-z]+$/: a glyph key, never an emoji.
func asciiLetters(s string) bool {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z') {
			return false
		}
	}
	return s != ""
}
