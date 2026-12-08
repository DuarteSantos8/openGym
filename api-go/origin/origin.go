/* Where a copied item came from: the `origin` field a routine, exercise or sound carries once a
 * trainer assigned it or it was taken from the shared library. One shape for both features
 * (trainer design 4.4, library design 2.2), cleaned the same way wherever it is written:
 *
 *   origin: { kind: 'trainer'|'library', id, sourceId, version, by, at, server? }
 *     id        the trainer's profile id, or the library item id ('s_…')
 *     sourceId  the original's id on the other side (the trainer's routine), when there is one
 *     version   the original's version at the time of copying
 *     by        the name to credit, a snapshot taken when copied (never looked up again)
 *     at        when it was copied (ms)
 *     server    the instance's ORIGIN, so a copy keeps saying where it came from after a move
 */
package origin

import (
	"math"
	"regexp"
	"strings"

	"app/core"
)

var kinds = map[string]bool{"trainer": true, "library": true}

// serverRE is `/^https?:\/\/[^\s/]+/i`. The class is spelled out because Go's \s is not
// JavaScript's: no space a browser would accept in a URL may pass here.
var serverRE = regexp.MustCompile(`(?i)^https?://[^\t\n\f\r \x{00a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}/]+`)

// str is `str`: a string with the control and bidi characters removed, cut to n.
func str(v any, n int) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		// \u0000-\u001f, \u007f, and the bidi overrides and isolates \u202a-\u202e, \u2066-\u2069
		if r <= 0x1f || r == 0x7f || (r >= 0x202a && r <= 0x202e) || (r >= 0x2066 && r <= 0x2069) {
			continue
		}
		b.WriteRune(r)
	}
	// shortcut: cut by rune, not by UTF-16 code unit as JS slice does, until a name outside the
	// BMP matters (a Go string cannot hold the lone surrogate JS would leave there anyway)
	if out := []rune(b.String()); len(out) > n {
		return string(out[:n])
	}
	return b.String()
}

// CleanOrigin is cleanOrigin: the one shape above, with every other field and every character a
// client should never have sent dropped. nil when there is nothing usable.
func CleanOrigin(o core.Obj) core.Obj {
	if o == nil || !kinds[core.Str(o, "kind")] {
		return nil
	}
	id := str(o["id"], 64)
	if id == "" {
		return nil
	}
	at := float64(0)
	if f, ok := o["at"].(float64); ok && !math.IsNaN(f) && !math.IsInf(f, 0) && f > 0 {
		at = math.Floor(f)
	}
	out := core.Obj{"kind": core.Str(o, "kind"), "id": id, "by": str(o["by"], 60), "at": at}
	if sourceID := str(o["sourceId"], 64); sourceID != "" {
		out["sourceId"] = sourceID
	}
	if v, ok := o["version"].(float64); ok && !math.IsNaN(v) && !math.IsInf(v, 0) && v == math.Trunc(v) && v > 0 {
		out["version"] = v
	}
	if server := str(o["server"], 200); serverRE.MatchString(server) {
		out["server"] = server
	}
	return out
}

// OriginInput is originFor's argument: the fields a copy is made from.
type OriginInput struct {
	Kind     string
	ID       string
	SourceID string
	Version  float64 // 0 when the original has no version
	By       string
	Server   string
	Now      float64
}

// OriginFor is originFor: the origin a copy gets when it is made; `by` and `at` are frozen here.
func OriginFor(in OriginInput) core.Obj {
	return CleanOrigin(core.Obj{
		"kind": in.Kind, "id": in.ID, "sourceId": in.SourceID, "version": in.Version,
		"by": in.By, "at": in.Now, "server": in.Server,
	})
}
