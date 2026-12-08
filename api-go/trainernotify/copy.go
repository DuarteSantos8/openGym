package trainernotify

// What a member is told when a trainer or gym does something, in their own language. The copy is
// api/trainers/push-copy.js, generated from the frontend's packs: gen.mjs writes trainer-copy.json
// from it and go:embed carries it, because the api image has no frontend.

import (
	_ "embed"
	"regexp"
	"strings"

	"app/core"
)

// Copy is one notice kind's line in one language.
type Copy struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

//go:generate node gen.mjs

//go:embed trainer-copy.json
var copyJSON []byte

// TrainerCopy is TRAINER_COPY: lang → notice kind ('connected', 'scopes', 'joined', 'change',
// 'suggest', 'comment', 'offer') → line.
var TrainerCopy = func() map[string]map[string]Copy {
	var m map[string]map[string]Copy
	if err := core.Unmarshal(copyJSON, &m); err != nil {
		panic(err)
	}
	return m
}()

// copyFor is the pack for a language: the exact tag, else its base tag ('pt-BR' → 'pt'), else en.
func copyFor(lang string) map[string]Copy {
	if c := TrainerCopy[lang]; c != nil {
		return c
	}
	if c := TrainerCopy[strings.Split(lang, "-")[0]]; c != nil {
		return c
	}
	return TrainerCopy["en"]
}

var placeholder = regexp.MustCompile(`\{([0-9])\}`)

// fill puts names into a line; a placeholder with no name becomes empty.
func fill(s string, names []string) string {
	if s == "" {
		return ""
	}
	return placeholder.ReplaceAllStringFunc(s, func(m string) string {
		if i := int(m[1] - '0'); i < len(names) {
			return names[i]
		}
		return ""
	})
}

// jsSlice is String.prototype.slice(0, n), in UTF-16 units.
var jsSlice = core.JSSlice

// TrainerPush is the push payload for one notice kind, or nil when there is no line for it. A
// non-empty body (a comment someone wrote) replaces the pack's body, cut to 180.
func TrainerPush(lang, kind string, names []string, body any) core.Obj {
	c, ok := copyFor(lang)[kind]
	if !ok {
		c, ok = TrainerCopy["en"][kind]
	}
	if !ok {
		return nil
	}
	text := fill(c.Body, names)
	// shortcut: a bool or array body falls back to the pack's line (only strings and numbers are
	// caller text), until a caller passes one.
	if body != nil {
		if s := core.Text(body); s != "" {
			text = jsSlice(s, 180)
		}
	}
	return core.Obj{"title": fill(c.Title, names), "body": text, "tag": "trainer-" + kind, "url": "#/settings/trainer"}
}
