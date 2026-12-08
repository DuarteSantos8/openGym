/* The nutrition hook (sources/nutrition.js): nothing linked by default, the openNutrition adapter
 * asking with the member's token only, the cache, and openNutrition's own summary.v1 names.
 * Ported from the nutrition cases of api/test/trainer-ops.test.js.
 */
package nutrition

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"app/core"
)

func envOf(kv map[string]string) func(string) string {
	return func(k string) string { return kv[k] }
}

func TestNullSourceIsTheDefault(t *testing.T) {
	var src Source = NullSource
	if src.ID() != "none" || src.Status("u") != "not-linked" || src.GetSummary("u", "", "") != nil {
		t.Fatal("the null source should know nothing")
	}
	if SourceFrom(envOf(nil), Options{}) != NullSource {
		t.Fatal("no NUTRITION_SOURCE should give the null source")
	}
	if SourceFrom(envOf(map[string]string{"NUTRITION_SOURCE": "opennutrition"}), Options{}) != NullSource {
		t.Fatal("no URL, no source")
	}
}

type asked struct {
	uri  string
	auth string
}

func TestOpenNutritionAsksWithTheMemberTokenOnly(t *testing.T) {
	var askedFor []asked
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		askedFor = append(askedFor, asked{uri: r.URL.RequestURI(), auth: r.Header.Get("Authorization")})
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"days":[{"date":"2026-11-04","kcal":2100.44,"protein":140,"secret":"x"},{"bad":1}]}`))
	}))
	defer srv.Close()
	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC).UnixMilli()
	src := NewOpenNutrition(Options{
		URL: srv.URL + "/",
		TokenFor: func(uid string) string {
			if uid == "u_lea" {
				return "tok"
			}
			return ""
		},
		HTTP: srv.Client(),
		Now:  func() int64 { return now },
	})
	if src.Status("u_tim") != "not-linked" {
		t.Fatal("u_tim is not linked")
	}
	if src.Status("u_lea") != "ok" {
		t.Fatal("u_lea is linked")
	}
	got := src.GetSummary("u_lea", "", "")
	want := core.Obj{"source": "opennutrition", "days": core.Arr{
		core.Obj{"date": "2026-11-04", "kcal": 2100.4, "protein": float64(140), "carbs": nil, "fat": nil, "logged": true},
	}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("summary: %v", got)
	}
	src.GetSummary("u_lea", "", "") // cached
	if len(askedFor) != 1 {
		t.Fatalf("requests: %v", askedFor)
	}
	if askedFor[0].uri != "/api/v1/integration/summary?from=2026-10-23&to=2026-11-05" {
		t.Fatalf("uri: %s", askedFor[0].uri)
	}
	if askedFor[0].auth != "Bearer tok" {
		t.Fatalf("auth: %s", askedFor[0].auth)
	}
	if CleanDay(core.Obj{"date": "x"}) != nil {
		t.Fatal("a bad date is not a day")
	}
}

func TestOpenNutritionErrorStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC).UnixMilli()
	src := NewOpenNutrition(Options{
		URL:      srv.URL,
		TokenFor: func(string) string { return "tok" },
		HTTP:     srv.Client(),
		Now:      func() int64 { return now },
	})
	if src.GetSummary("u", "", "") != nil {
		t.Fatal("a failed ask is an empty summary")
	}
	if src.Status("u") != "error" {
		t.Fatal("a failed ask shows as error for a while")
	}
}

func TestCleanDayReadsSummaryV1Names(t *testing.T) {
	got := CleanDay(core.Obj{
		"date": "2026-10-05", "energy": float64(2512), "protein": float64(171), "carbohydrate": float64(280),
		"fat": nil, "complete": true, "targets": core.Obj{"energy": float64(2600), "protein": float64(170)},
		"proteinMeals": float64(4),
	})
	want := core.Obj{
		"date": "2026-10-05", "kcal": float64(2512), "protein": float64(171), "carbs": float64(280),
		"fat": nil, "target": core.Obj{"kcal": float64(2600), "protein": float64(170)},
		"logged": true, "proteinMeals": float64(4),
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("day: %v", got)
	}
	// A missing value stays missing: +null is 0, which read an unlogged macro as zero.
	if d := CleanDay(core.Obj{"date": "2026-10-05", "kcal": nil}); d["kcal"] != nil {
		t.Fatalf("kcal: %v", d["kcal"])
	}
	if d := CleanDay(core.Obj{"date": "2026-10-05", "logged": false}); d["logged"] != false {
		t.Fatalf("logged: %v", d["logged"])
	}
}
