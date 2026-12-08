package feature_test

import (
	"net/http/httptest"
	"testing"

	"app/routes"
	"app/tests"
)

func TestUnknownRouteIsJSON404(t *testing.T) {
	c := tests.New(t, nil, routes.All)
	c.Get("/api/nope").AssertStatus(404).AssertJSON(map[string]any{"error": "not found"})
}

func TestPreflightAnswersTheApp(t *testing.T) {
	c := tests.New(t, nil, routes.All)
	req := httptest.NewRequest("OPTIONS", "/api/data", nil)
	req.Header.Set("Origin", "capacitor://localhost")
	req.Header.Set("Access-Control-Request-Private-Network", "true")
	c.Do(req).AssertStatus(204).
		AssertHeader("Access-Control-Allow-Origin", "capacitor://localhost").
		AssertHeader("Access-Control-Allow-Private-Network", "true")
}

func TestDotSegmentsAreRefused(t *testing.T) {
	c := tests.New(t, nil, routes.All)
	c.Get("/api/media/../data").AssertStatus(400)
	c.Get("/api/media/%2e%2e/data").AssertStatus(400)
	c.Get("/api/media/..%5Cdata").AssertStatus(404) // new URL leaves %5C alone: routed, and no route
}
