// Package library ports api/library/: the shared community library's switches, moderation rules,
// and (in later files of this package) its store, payload cleaners, metadata checks and routes.
//
// This file is api/library/config.js: the switches the environment gives a running server
// (docs/dev/SHARED-LIBRARY-API.md, docs/SELF_HOSTING.md). LIBRARY=on is the master switch and is
// off by default, so an instance that never asked for a community library has no routes, no
// config block and no trace of it. SHARING=off still wins over it (permissions.js reads that one
// too, and a later unit ports it).
package library

import (
	"math"
	"regexp"
	"strconv"
	"strings"

	"app/core"
)

var (
	onRE  = regexp.MustCompile(`(?i)^(1|true|yes|on)$`)
	offRE = regexp.MustCompile(`(?i)^(0|false|no|off)$`)
)

// BaseTypes are what anyone may share. PersonalTypes need SHARE_PERSONAL_MEDIA: they are photos
// of people.
var (
	BaseTypes     = []string{"sound", "exercise", "plan", "equipment", "tip", "look", "measures", "avatar"}
	PersonalTypes = []string{"photo", "formvideo", "progress"}
	AllTypes      = append(append([]string{}, BaseTypes...), PersonalTypes...)
)

// Config is libraryConfig's object.
type Config struct {
	On            bool
	Types         []string
	Review        bool
	PersonalMedia bool
	QuotaMB       float64 // per person, across everything they share; 0 = no cap
	VideoMB       float64 // tighter than private uploads: many people load it
	ImageMB       float64
	GifMB         float64
	SoundMB       float64
	SoundSec      float64
	AvatarKB      float64
	Autohide      int
	PerType       int
	GraceDays     float64
}

// TextLimits is TEXT: the title and description caps a shared item may use.
type TextLimits struct {
	Title, Desc, Tip, Note int
}

var Text = TextLimits{Title: 60, Desc: 500, Tip: 500, Note: 300}

// LibraryConfig reads the switches from the process environment, at every call (tests set the
// environment per test).
func LibraryConfig() Config { return configFrom(core.Env) }

// configFrom is libraryConfig(env). getenv is a map lookup for the unit tests, which pass an
// object the way the JS tests do.
func configFrom(getenv func(string) string) Config {
	on := onRE.MatchString(strings.TrimSpace(getenv("LIBRARY"))) &&
		!offRE.MatchString(strings.TrimSpace(getenv("SHARING")))
	personalMedia := onRE.MatchString(strings.TrimSpace(getenv("SHARE_PERSONAL_MEDIA")))
	allowed := BaseTypes
	if personalMedia {
		allowed = AllTypes
	}
	listed := splitList(getenv("SHARE_TYPES"))
	// A list that names personal types without SHARE_PERSONAL_MEDIA still leaves them out: that
	// switch is the one that decides about photos of people.
	types := []string{} // never nil: JSON.stringify writes [], and so must this
	if len(listed) > 0 {
		for _, t := range allowed {
			if has(listed, t) {
				types = append(types, t)
			}
		}
	} else {
		types = append([]string{}, allowed...)
	}
	if personalMedia && len(listed) > 0 && !hasAny(listed, PersonalTypes) {
		types = append(types, PersonalTypes...)
	}
	return Config{
		On:            on,
		Types:         types,
		Review:        onRE.MatchString(strings.TrimSpace(getenv("SHARE_REVIEW"))),
		PersonalMedia: personalMedia,
		QuotaMB:       num(getenv, "SHARE_QUOTA_MB", 50, 0),
		VideoMB:       num(getenv, "SHARE_VIDEO_MAX_MB", 25, 0.001),
		ImageMB:       num(getenv, "SHARE_IMAGE_MAX_MB", 2, 0.001),
		GifMB:         num(getenv, "SHARE_GIF_MAX_MB", 8, 0.001),
		SoundMB:       num(getenv, "SHARE_SOUND_MAX_MB", 2, 0.001),
		SoundSec:      num(getenv, "SHARE_SOUND_MAX_SEC", 30, 1),
		AvatarKB:      num(getenv, "SHARE_AVATAR_MAX_KB", 32, 1),
		Autohide:      int(math.Floor(num(getenv, "SHARE_AUTOHIDE_REPORTS", 3, 1))),
		PerType:       int(math.Floor(num(getenv, "SHARE_ITEMS_PER_TYPE", 50, 1))),
		GraceDays:     num(getenv, "SHARE_GC_GRACE_DAYS", 14, 0),
	}
}

// num is libraryConfig's num(): a finite number at or above min, else def. An unset, empty or
// unparsable value takes def, as Number.isFinite(n) does in the JS.
func num(getenv func(string) string, key string, def, min float64) float64 {
	raw := strings.TrimSpace(getenv(key))
	if raw == "" {
		return def
	}
	n, err := strconv.ParseFloat(raw, 64)
	if err != nil || math.IsNaN(n) || math.IsInf(n, 0) || n < min {
		return def
	}
	return n
}

// splitList is String(s || ”).split(',').map(s => s.trim()).filter(Boolean).
func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func has(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

func hasAny(list, wants []string) bool {
	for _, w := range wants {
		if has(list, w) {
			return true
		}
	}
	return false
}

// PublicLibraryConfig is publicLibraryConfig: the block GET /api/config hands a session. Only the
// consent keys that exist survive, as JSON.stringify drops the undefined ones.
func PublicLibraryConfig(c Config, consent core.Obj) core.Obj {
	block := core.Obj{}
	for _, k := range []string{"kind", "v", "hash"} {
		if v, ok := consent[k]; ok {
			block[k] = v
		}
	}
	return core.Obj{
		"types":         c.Types,
		"review":        c.Review,
		"personalMedia": c.PersonalMedia,
		"limits": core.Obj{
			"quotaMB":  c.QuotaMB,
			"videoMB":  c.VideoMB,
			"imageMB":  c.ImageMB,
			"gifMB":    c.GifMB,
			"soundMB":  c.SoundMB,
			"soundSec": c.SoundSec,
			"title":    Text.Title,
			"desc":     Text.Desc,
		},
		"consent": block,
	}
}
