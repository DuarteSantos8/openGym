package integrations

import (
	"strings"
	"testing"
)

// The sign-in start and the callback are redirects, never JSON: to the provider, then back to
// Settings → Integrations with how it went in the query.
func TestStravaRedirects(t *testing.T) {
	_, as, _ := start(t, map[string]string{
		"INTEGRATIONS": "strava", "STRAVA_CLIENT_ID": "4242", "STRAVA_CLIENT_SECRET": "shh",
		"ORIGIN": "https://gym.example.com",
	})
	page := as("u_a").WithoutRedirects()

	r := page.Get("/api/integrations/oauth/start?provider=strava").AssertStatus(302)
	to := r.Header.Get("Location")
	if !strings.HasPrefix(to, "https://www.strava.com/") ||
		!strings.Contains(to, "redirect_uri=https%3A%2F%2Fgym.example.com%2Fapi%2Fintegrations%2Foauth%2Fcallback") ||
		!strings.Contains(to, "state=") {
		t.Fatalf("start %q", to)
	}
	if r.Header.Get("Referrer-Policy") != "no-referrer" || r.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("headers %v", r.Header)
	}

	// Anyone else goes back to Settings to sign in first.
	anon := as("u_a").WithHeader("Cookie", "").WithoutRedirects()
	anon.Get("/api/integrations/oauth/start?provider=strava").AssertStatus(302).
		AssertHeader("Location", "https://gym.example.com/#/settings/integrations?intg=strava&error=signin")

	// A callback that is not ours goes back with the reason.
	page.Get("/api/integrations/oauth/callback?state=nope&code=x&scope=activity:write").AssertStatus(302).
		AssertHeader("Location", "https://gym.example.com/#/settings/integrations?intg=strava&error=state")
}

func TestStravaOffWithoutCredentials(t *testing.T) {
	_, as, _ := start(t, map[string]string{"INTEGRATIONS": "strava"})
	as("u_a").WithoutRedirects().Get("/api/integrations/oauth/start?provider=strava").AssertStatus(302).
		AssertHeader("Location", "http://localhost:8080/#/settings/integrations?intg=strava&error=off")
}

func TestNoSuchProvider(t *testing.T) {
	_, as, _ := start(t, map[string]string{"INTEGRATIONS": "webhook"})
	as("u_a").WithoutRedirects().Get("/api/integrations/oauth/start?provider=nope").AssertStatus(302).
		AssertHeader("Location", "http://localhost:8080/#/settings/integrations?intg=nope&error=missing")
}
