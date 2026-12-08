package pushmessages

import (
	"fmt"
	"strings"
	"testing"

	"app/core"
	"app/nudge"
	"app/nudgecopy"
)

// api/test/push-messages.test.js, case for case.

func TestLocalizesEveryNotificationInPtBR(t *testing.T) {
	if got, want := RestTimerPush("pt-BR", nil), (Push{"Descanso terminado 💪", "Hora da próxima série.", "rest-timer"}); got != want {
		t.Fatalf("rest push %+v, want %+v", got, want)
	}
	if got, want := TestPush("pt-BR"), (Push{"openGym", "Notificação de teste ✅ É assim que os alertas aparecem.", "test"}); got != want {
		t.Fatalf("test push %+v, want %+v", got, want)
	}
	routine := core.Obj{"name": "Treino A", "emoji": "💪"}
	if got, want := DayReminderPush("pt-BR", routine), (Push{"💪 Treino A hoje", "Está no seu plano. Bora treinar 💪", "day-reminder"}); got != want {
		t.Fatalf("day reminder %+v, want %+v", got, want)
	}
}

func TestLocalizesEveryNotificationInID(t *testing.T) {
	if got, want := RestTimerPush("id", nil), (Push{"Istirahat selesai 💪", "Saatnya set berikutnya.", "rest-timer"}); got != want {
		t.Fatalf("rest push %+v, want %+v", got, want)
	}
	if got, want := TestPush("id"), (Push{"openGym", "Notifikasi uji coba ✅ Begini tampilan notifikasinya.", "test"}); got != want {
		t.Fatalf("test push %+v, want %+v", got, want)
	}
	routine := core.Obj{"name": "Latihan A", "emoji": "💪"}
	if got, want := DayReminderPush("id", routine), (Push{"💪 Latihan A hari ini", "Sudah ada di jadwalmu. Ayo mulai latihan 💪", "day-reminder"}); got != want {
		t.Fatalf("day reminder %+v, want %+v", got, want)
	}
	if got, want := DayReminderPush("id", nil), (Push{"Jadwal latihan hari ini", "Sudah ada di jadwalmu. Ayo mulai latihan 💪", "day-reminder"}); got != want {
		t.Fatalf("day reminder without a routine %+v, want %+v", got, want)
	}
}

func TestKeepsTheExistingEnglishCopyAsTheFallback(t *testing.T) {
	if RestTimerPush("fr", nil) != RestTimerPush("en", nil) {
		t.Fatal("an unknown language should read English")
	}
	if got := DayReminderPush("unknown", nil).Title; got != "Workout planned today" {
		t.Fatalf("fallback title %q", got)
	}
	if got := TestPush("").Body; got != "Test notification ✅ This is what alerts look like." {
		t.Fatalf("fallback body %q", got)
	}
}

// Routines stopped storing a literal emoji when the glyph picker landed: `emoji` now holds an
// icon key the app renders as an SVG. A notification has no SVG, so before this the reminder read
// "dumbbell Push today" — the key's own name, on the lock screen.
func TestRendersAGlyphKeyAsAnEmoji(t *testing.T) {
	for key, want := range map[string]string{"dumbbell": "🏋️", "figureRun": "🏃", "legs": "🦵"} {
		if got := RoutineEmoji(key); got != want {
			t.Fatalf("RoutineEmoji(%q) = %q, want %q", key, got, want)
		}
	}
	routine := core.Obj{"name": "Costas e Bíceps", "emoji": "dumbbell"}
	if got, want := DayReminderPush("pt-BR", routine).Title, "🏋️ Costas e Bíceps hoje"; got != want {
		t.Fatalf("day reminder title %q, want %q", got, want)
	}
}

func TestLeavesALiteralEmojiAloneAndFallsBackForAnythingElse(t *testing.T) {
	if got := RoutineEmoji("💪"); got != "💪" {
		t.Fatalf("RoutineEmoji(💪) = %q", got)
	}
	if got := RoutineEmoji("🏋️‍♀️"); got != "🏋️‍♀️" {
		t.Fatalf("RoutineEmoji(🏋️‍♀️) = %q", got)
	}
	// An icon key the picker no longer offers is still ASCII, so it falls back to the default
	// rather than reaching the phone as a word.
	for _, v := range []any{"trophy", "", nil} {
		if got := RoutineEmoji(v); got != "🏋️" {
			t.Fatalf("RoutineEmoji(%v) = %q, want the default", v, got)
		}
	}
}

func TestTheRestPushNamesTheNextSetAsOneCleanLine(t *testing.T) {
	got := RestTimerPush("de", "Bankdrücken, 80 kg × 8")
	if want := (Push{RestTimerPush("de", nil).Title, "Bankdrücken, 80 kg × 8", "rest-timer"}); got != want {
		t.Fatalf("rest push %+v, want %+v", got, want)
	}
	if got, want := RestTimerPush("en", "   ").Body, RestTimerPush("en", nil).Body; got != want {
		t.Fatalf("blank next gave %q, want %q", got, want)
	}
	if got, want := RestTimerPush("en", core.Obj{"evil": true}).Body, RestTimerPush("en", nil).Body; got != want {
		t.Fatalf("non-string next gave %q, want %q", got, want)
	}
	if got := CleanNext("Plank,\n45 s\u202e"); got != "Plank, 45 s" {
		t.Fatalf("CleanNext = %q", got)
	}
	if got := len(CleanNext(strings.Repeat("x", 300))); got != 120 {
		t.Fatalf("CleanNext kept %d characters, want 120", got)
	}
}

// The `push text` case of api/test/nudge.test.js: by tone, one line per date, routine name filled
// in, localized.
// nudgecopy exposes no language list, so these are copy.json's keys.
var nudgeLangs = []string{
	"en", "ar", "bn", "cs", "da", "de", "es", "fa", "fr", "hi", "hu", "id", "it", "ja", "ko",
	"lt", "pl", "pt", "pt-BR", "ru", "sv", "th", "tr", "uk", "vi", "zh", "zh-TW",
}

func TestNudgePushText(t *testing.T) {
	const iso = "2026-09-07"
	i := nudge.LineIndex(iso, 4)
	en := NudgePush("en", "guilt", core.Obj{"name": "Push Day"}, iso)
	if en.Title != "I miss you" {
		t.Fatalf("title %q", en.Title)
	}
	want := strings.Replace(nudgecopy.Copy("en")["guilt"].Lines[i], "{0}", "Push Day", 1)
	if en.Body != want {
		t.Fatalf("body %q, want %q", en.Body, want)
	}
	if en.Tag != "nudge" {
		t.Fatalf("tag %q", en.Tag)
	}
	// the next day takes the next line
	if next := NudgePush("en", "guilt", core.Obj{"name": "Push Day"}, "2026-09-08").Body; next == en.Body {
		t.Fatalf("two days share the line %q", next)
	}
	// every tone, every language: a title and the routine's name where the line has a slot
	for _, lang := range nudgeLangs {
		for _, tone := range []string{"friendly", "guilt", "drill"} {
			for d := 1; d <= 4; d++ {
				p := NudgePush(lang, tone, core.Obj{"name": "Ω"}, fmt.Sprintf("2026-09-0%d", d))
				if p.Title == "" || p.Body == "" || strings.Contains(p.Body, "{0}") {
					t.Fatalf("%s/%s: title %q, body %q", lang, tone, p.Title, p.Body)
				}
			}
		}
	}
	if got := NudgePush("de", "drill", nil, iso).Title; got != "Achtung, Rekrut!" {
		t.Fatalf("de drill title %q", got)
	}
	if got := NudgePush("pt-BR", "friendly", nil, iso).Title; got != "Está tudo bem?" {
		t.Fatalf("pt-BR friendly title %q", got)
	}
	// unknown language and tone fall back to English and friendly; de-CH writes ss
	if a, b := NudgePush("xx", "mean", core.Obj{"name": "A"}, iso), NudgePush("en", "friendly", core.Obj{"name": "A"}, iso); a != b {
		t.Fatalf("fallback %+v, want %+v", a, b)
	}
	for _, tone := range []string{"friendly", "guilt", "drill"} {
		for d := 1; d <= 4; d++ {
			if body := NudgePush("de-CH", tone, core.Obj{"name": "A"}, fmt.Sprintf("2026-09-0%d", d)).Body; strings.Contains(body, "ß") {
				t.Fatalf("de-CH/%s keeps ß: %q", tone, body)
			}
		}
	}
	// a name with $-patterns is inserted literally
	joined := NudgePush("en", "friendly", core.Obj{"name": "$& $1"}, "2026-09-04").Body +
		NudgePush("en", "friendly", core.Obj{"name": "$& $1"}, "2026-09-05").Body
	if !strings.Contains(joined, "$& $1") {
		t.Fatalf("$-patterns mangled: %q", joined)
	}
}
