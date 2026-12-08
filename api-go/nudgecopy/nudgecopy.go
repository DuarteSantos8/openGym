// Package nudgecopy is the server's copy of the missed-workout nudge text (api/nudge-copy.js).
//
// The words are generated from the frontend's locale packs by api/scripts/build-nudge-copy.mjs;
// the api image carries no frontend, so the text lives here too. copy.json is lifted from that
// module by gen.mjs (`go generate ./nudgecopy`) and embedded, so the two cannot drift silently.
package nudgecopy

import (
	_ "embed"
	"strings"

	"app/core"
)

//go:generate node gen.mjs

// NudgeTones are the tones the nudge knows, in the frontend's order (api/nudge.js NUDGE_TONES).
var NudgeTones = []string{"friendly", "guilt", "drill"}

// Tone is one tone's title and its lines; "{0}" in a line is the routine's name.
type Tone struct {
	Title string   `json:"title"`
	Lines []string `json:"lines"`
}

//go:embed copy.json
var raw []byte

var copyByLang map[string]map[string]Tone

func init() {
	if err := core.Unmarshal(raw, &copyByLang); err != nil {
		panic("nudgecopy: bad copy.json: " + err.Error())
	}
}

// Copy is NUDGE_COPY[lang] || NUDGE_COPY.en, with de-CH written as de with ß as ss (the frontend's
// DERIVED_LOCALES; push-messages.js nudgeCopyFor).
func Copy(lang string) map[string]Tone {
	if lang == "de-CH" {
		de := copyByLang["de"]
		out := make(map[string]Tone, len(de))
		for name, c := range de {
			lines := make([]string, len(c.Lines))
			for i, l := range c.Lines {
				lines[i] = strings.ReplaceAll(l, "ß", "ss")
			}
			out[name] = Tone{Title: strings.ReplaceAll(c.Title, "ß", "ss"), Lines: lines}
		}
		return out
	}
	if c, ok := copyByLang[lang]; ok {
		return c
	}
	return copyByLang["en"]
}

// ToneFor is the copy for lang and tone; an unknown tone is friendly, as in nudgePush.
func ToneFor(lang, tone string) Tone {
	c := Copy(lang)
	if _, ok := copyByLang["en"][tone]; !ok {
		tone = "friendly"
	}
	return c[tone]
}
