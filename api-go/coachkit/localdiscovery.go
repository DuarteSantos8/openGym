// Finding a model server on the home network (Ollama, LM Studio, llama.cpp) without typing an
// address. A fixed list of candidates is asked for its model list, briefly and in parallel; what
// answers like an OpenAI-compatible server is offered. The list never comes from a request body,
// so this cannot be pointed at an arbitrary host.
package coachkit

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"app/core"
)

// LocalPort is one known local server: the port it listens on and what it usually is.
type LocalPort struct {
	Port int
	Kind string
}

// LocalPorts are the ports tried on every host.
var LocalPorts = []LocalPort{
	{Port: 11434, Kind: "Ollama"},
	{Port: 1234, Kind: "LM Studio"},
	{Port: 8080, Kind: "llama.cpp"},
}

// Candidate is a base URL to probe, and what answered there.
type Candidate struct {
	Base   string
	Kind   string
	Models []string
}

var hostRe = regexp.MustCompile(`^[A-Za-z0-9.:-]+$`)

// CandidatesFor is every known port per host, deduplicated, at most max (0 means 24).
func CandidatesFor(hosts []string, max int) []Candidate {
	if max == 0 {
		max = 24
	}
	out := []Candidate{}
	for _, h := range hosts {
		host := strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(h), "["), "]")
		if host == "" || !hostRe.MatchString(host) {
			continue
		}
		shown := host
		if strings.Contains(host, ":") {
			shown = "[" + host + "]"
		}
		for _, p := range LocalPorts {
			base := fmt.Sprintf("http://%s:%d/v1", shown, p.Port)
			if !hasBase(out, base) {
				out = append(out, Candidate{Base: base, Kind: p.Kind})
			}
		}
	}
	if len(out) > max {
		out = out[:max]
	}
	return out
}

func hasBase(list []Candidate, base string) bool {
	for _, c := range list {
		if c.Base == base {
			return true
		}
	}
	return false
}

// FetchFunc is the fetch a probe uses; the tests hand in their own.
type FetchFunc func(ctx context.Context, url string) (*http.Response, error)

// DiscoverOptions is discoverLocal's options object. Zero fields take the JS defaults (the real
// fetch, 1500 ms).
type DiscoverOptions struct {
	Fetch     FetchFunc
	TimeoutMs float64
}

// DiscoverLocal asks every candidate for its models and returns the ones that answered, in list
// order.
func DiscoverLocal(candidates []Candidate, opts *DiscoverOptions) []Candidate {
	var fetch FetchFunc = get
	timeoutMs := 1500.0
	if opts != nil {
		if opts.Fetch != nil {
			fetch = opts.Fetch
		}
		if opts.TimeoutMs != 0 {
			timeoutMs = opts.TimeoutMs
		}
	}
	found := make([]Candidate, len(candidates))
	var wg sync.WaitGroup
	for i, c := range candidates {
		wg.Add(1)
		go func(i int, c Candidate) {
			defer wg.Done()
			found[i] = probe(c, fetch, timeoutMs)
		}(i, c)
	}
	wg.Wait()
	out := []Candidate{}
	for _, c := range found {
		if c.Base != "" {
			out = append(out, c)
		}
	}
	return out
}

func get(ctx context.Context, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return nil, err
	}
	return http.DefaultClient.Do(req)
}

func probe(c Candidate, fetch FetchFunc, timeoutMs float64) Candidate {
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutMs*float64(time.Millisecond)))
	defer cancel()
	res, err := fetch(ctx, c.Base+"/models")
	if err != nil {
		return Candidate{}
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return Candidate{}
	}
	body, err := io.ReadAll(res.Body)
	if err != nil {
		return Candidate{}
	}
	var data any
	if err := json.Unmarshal(body, &data); err != nil {
		return Candidate{}
	}
	obj, ok := data.(map[string]any)
	if !ok {
		return Candidate{}
	}
	list := obj["models"]
	if v := obj["data"]; core.Truthy(v) {
		list = v
	}
	arr, ok := list.([]any)
	if !ok {
		return Candidate{}
	}
	models := []string{}
	for _, m := range arr {
		var id any = m
		if _, isString := m.(string); !isString {
			if o, isObj := m.(map[string]any); isObj {
				id = o["id"]
				if !core.Truthy(id) {
					id = o["name"]
				}
			} else {
				id = nil
			}
		}
		if s, isString := id.(string); isString && s != "" {
			models = append(models, s)
		}
	}
	if len(models) > 50 {
		models = models[:50]
	}
	c.Models = models
	return c
}
