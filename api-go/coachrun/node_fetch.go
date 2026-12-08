/* A fetch for the server that waits as long as a job may.
 *
 * Node's global fetch is undici with a hard 300-second headers timeout: the connection is torn
 * down and the adapter sees a generic "fetch failed", however long the job's own timeout was. A
 * cloud API answers well inside that; a local model on a small box legitimately does not, and
 * COACH_JOB_TIMEOUT_MS exists precisely for it. So the job runner hands the HTTP adapters this
 * fetch instead, with the transport timeouts derived from the job timeout rather than from
 * net/http's idea of patience.
 *
 * Ported from api/coach/node-fetch.js: the undici Agent becomes an *http.Client built once for
 * the job timeout in force, and the fetch it hands out is that client's Do.
 */

package coachrun

import (
	"math"
	"net"
	"net/http"
	"sync"
	"time"
)

const (
	graceMs        = 15000
	minBudgetMs    = 60000
	connectTimeout = 30000 * time.Millisecond
)

// Fetch is the coach's fetch: take a request, answer with a response. An adapter takes whichever
// fetch it is given, so a test can hand it a stub.
type Fetch func(*http.Request) (*http.Response, error)

var (
	clientsMu sync.Mutex
	clients   = map[float64]*http.Client{}
)

// DispatcherFor is dispatcherFor(timeoutMs): the client whose transport waits as long as a job
// may, built once per budget. A caller's request context still wins.
func DispatcherFor(timeoutMs float64) *http.Client {
	budget := budgetMs(timeoutMs)
	clientsMu.Lock()
	defer clientsMu.Unlock()
	if c, ok := clients[budget]; ok {
		return c
	}
	wait := time.Duration(budget) * time.Millisecond
	c := &http.Client{Transport: &http.Transport{
		DialContext:           (&net.Dialer{Timeout: connectTimeout}).DialContext,
		ResponseHeaderTimeout: wait,
		// shortcut: net/http has no bodyTimeout; the whole call is bounded by the request
		// context the adapter builds from the job timeout, which is where a body read hangs.
	}}
	clients[budget] = c
	return c
}

// FetchFor is fetchFor(timeoutMs): fetch(url, init) that will wait `timeoutMs` for the provider.
func FetchFor(timeoutMs float64) Fetch {
	c := DispatcherFor(timeoutMs)
	return c.Do
}

// budgetMs is `Math.max(60000, +timeoutMs || 0) + GRACE_MS`, in whole milliseconds (the cache
// key).
func budgetMs(timeoutMs float64) float64 {
	if math.IsNaN(timeoutMs) || timeoutMs < 0 {
		timeoutMs = 0
	}
	return math.Max(minBudgetMs, timeoutMs) + graceMs
}
