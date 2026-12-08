// The server-side fetch must outlast its transport's own patience, or a local model that needs
// minutes fails as "could not reach". Ported from api/test/node-fetch.test.js.
package coachrun

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func slowServer(t *testing.T, delay time.Duration) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(delay)
		w.Header().Set("content-type", "application/json")
		w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(s.Close)
	return s
}

func TestTheJobFetchWaitsAsLongAsTheJobTimeout(t *testing.T) {
	s := slowServer(t, 800*time.Millisecond)
	// A transport with a 100 ms headers timeout is "the default, only smaller"; its error is what
	// the adapter reports as "could not reach".
	short := &http.Client{Transport: &http.Transport{ResponseHeaderTimeout: 100 * time.Millisecond}}
	req, _ := http.NewRequest("GET", s.URL, nil)
	if _, err := short.Do(req); err == nil {
		t.Fatal("a short-headers client did not give up")
	}
	req, _ = http.NewRequest("GET", s.URL, nil)
	res, err := FetchFor(60000)(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var body map[string]any
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil || body["ok"] != true {
		t.Fatalf("got %v, %v", body, err)
	}
}

func TestTheBudgetFollowsTheJobTimeoutAndNeverDropsBelowAMinutePlusGrace(t *testing.T) {
	headerWait := func(c *http.Client) time.Duration {
		return c.Transport.(*http.Transport).ResponseHeaderTimeout
	}
	if got := headerWait(DispatcherFor(25 * 60000)); got < 25*time.Minute {
		t.Fatalf("a 25 minute job got %v", got)
	}
	if got := headerWait(DispatcherFor(1000)); got < time.Minute {
		t.Fatalf("the floor is missing: %v", got)
	}
	if DispatcherFor(300000) != DispatcherFor(300000) {
		t.Fatal("one client per budget, not one per call")
	}
	for _, ms := range []float64{0, 1000, -5} {
		if got := headerWait(DispatcherFor(ms)); got != time.Duration(minBudgetMs+graceMs)*time.Millisecond {
			t.Fatalf("%v ms got %v", ms, got)
		}
	}
}

func TestACancelledRequestStillWinsOverTheTransportBudget(t *testing.T) {
	s := slowServer(t, 400*time.Millisecond)
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", s.URL, nil)
	if _, err := FetchFor(60000)(req); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("got %v", err)
	}
}
