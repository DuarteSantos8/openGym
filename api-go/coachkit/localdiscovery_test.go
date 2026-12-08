// Finding a model server on the home network without typing an address. Ported from
// api/test/local-discovery.test.js.
package coachkit

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func models(page string, ok bool) (*http.Response, error) {
	status := 500
	if ok {
		status = 200
	}
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(page))}, nil
}

func TestCandidatesEveryKnownPortPerHostIPv6BracketedJunkDroppedCapped(t *testing.T) {
	c := CandidatesFor([]string{"192.168.1.5", "::1", "bad host/x", "192.168.1.5"}, 0)
	bases := []string{}
	for _, x := range c {
		bases = append(bases, x.Base)
	}
	eq(t, bases, []string{
		"http://192.168.1.5:11434/v1", "http://192.168.1.5:1234/v1", "http://192.168.1.5:8080/v1",
		"http://[::1]:11434/v1", "http://[::1]:1234/v1", "http://[::1]:8080/v1",
	}, "every known port per host, IPv6 bracketed, junk dropped, no duplicate")
	eq(t, c[0].Kind, "Ollama", "the kind is what the port usually is")
	hosts := make([]string, 20)
	for i := range hosts {
		hosts[i] = "10.0.0." + string(rune('0'+i/10)) + string(rune('0'+i%10))
	}
	eq(t, len(CandidatesFor(hosts, 5)), 5, "capped at max")
	eq(t, len(CandidatesFor(hosts, 0)), 24, "the default cap is 24")
}

func TestDiscoveryKeepsWhatAnswersWithAModelList(t *testing.T) {
	fetch := func(ctx context.Context, url string) (*http.Response, error) {
		switch {
		case strings.HasPrefix(url, "http://a:11434"):
			return models(`{"data":[{"id":"qwen3:4b"}]}`, true)
		case strings.HasPrefix(url, "http://a:1234"):
			return models(`<html>router</html>`, true)
		case strings.HasPrefix(url, "http://a:8080"):
			return models("", false)
		}
		return nil, io.ErrClosedPipe
	}
	found := DiscoverLocal(CandidatesFor([]string{"a", "b"}, 0), &DiscoverOptions{Fetch: fetch})
	eq(t, len(found), 1, "only the one that answered like an OpenAI-compatible server")
	eq(t, found[0], Candidate{Base: "http://a:11434/v1", Kind: "Ollama", Models: []string{"qwen3:4b"}}, "what it found")
}

func TestAModelListIsCappedAndNamed(t *testing.T) {
	page := `{"models":["m1","m2"]}`
	fetch := func(ctx context.Context, url string) (*http.Response, error) { return models(page, true) }
	found := DiscoverLocal(CandidatesFor([]string{"a"}, 0), &DiscoverOptions{Fetch: fetch})
	eq(t, len(found), 3, "every port answered")
	eq(t, found[0].Models, []string{"m1", "m2"}, "the models, from `models` when `data` is not there")

	many := `{"data":["`
	for i := 0; i < 60; i++ {
		if i > 0 {
			many += `","`
		}
		many += "m"
	}
	many += `"]}`
	fetch = func(ctx context.Context, url string) (*http.Response, error) { return models(many, true) }
	found = DiscoverLocal(CandidatesFor([]string{"a"}, 1), &DiscoverOptions{Fetch: fetch})
	eq(t, len(found[0].Models), 50, "fifty models at most")
}

func TestAHostThatNeverAnswersIsGivenUpOnAtTheTimeout(t *testing.T) {
	never := func(ctx context.Context, url string) (*http.Response, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	start := time.Now()
	found := DiscoverLocal(CandidatesFor([]string{"slow"}, 0), &DiscoverOptions{Fetch: never, TimeoutMs: 50})
	eq(t, len(found), 0, "nothing found")
	truth(t, time.Since(start) < time.Second, "given up on quickly")
}
