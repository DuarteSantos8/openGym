package media

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"app/core"

	"go.laravel.com/web"
)

// Received is receive()'s answer: the status and body the route answers with.
type Received struct {
	Status int
	Body   core.Obj
}

type streamed struct {
	size int64
	sha  string
	head []byte
}

// contentType is the declared mime, without its parameters.
func contentType(v string) string {
	if i := strings.IndexByte(v, ';'); i >= 0 {
		v = v[:i]
	}
	return strings.ToLower(strings.TrimSpace(v))
}

// contentLength is the declared length, nil when the request does not say (chunked encoding).
func contentLength(r *web.Request) *int64 {
	if r.ContentLength < 0 {
		return nil
	}
	n := r.ContentLength
	return &n
}

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("media: no randomness: " + err.Error())
	}
	return hex.EncodeToString(b)
}

// streamToFile streams body into a new file, hashing and counting on the way. It returns once
// every byte is on disk and the file is closed, so the caller can unlink it without racing a late
// open(). It fails with a MediaError past max bytes (413) or after idleMs without a byte (408),
// with ErrClientGone when the client hangs up, and with the disk's error otherwise.
func (s *Store) streamToFile(body io.ReadCloser, file string, max int64, maxMB float64) (streamed, error) {
	out, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return streamed{}, err
	}
	fail := func(err error) (streamed, error) {
		_ = out.Close()
		return streamed{}, err
	}
	h := sha256.New()
	var head []byte
	var size int64
	var timedOut atomic.Bool
	// A stall is cut off by closing the body from the timer: Read returns, and the flag says why.
	// (A real server body cannot be interrupted mid-read; the route should set a read deadline.)
	timer := time.AfterFunc(time.Duration(s.idleMs)*time.Millisecond, func() {
		timedOut.Store(true)
		_ = body.Close()
	})
	defer timer.Stop()
	buf := make([]byte, 256*1024)
	for {
		n, rerr := body.Read(buf)
		if timedOut.Load() {
			return fail(NewError(408, "timeout", nil, map[string]string{"Connection": "close"}))
		}
		if n > 0 {
			timer.Reset(time.Duration(s.idleMs) * time.Millisecond)
			size += int64(n)
			if size > max {
				return fail(NewError(413, "media-too-large", core.Obj{"maxMB": maxMB}, nil))
			}
			_, _ = h.Write(buf[:n])
			if len(head) < HeadBytes {
				want := HeadBytes - len(head)
				if want > n {
					want = n
				}
				// Copied, so the head does not keep a whole socket chunk alive.
				head = append(head, buf[:want]...)
			}
			if _, werr := out.Write(buf[:n]); werr != nil {
				if errors.Is(werr, errNoSpace) {
					return fail(NewError(507, "storage-full", nil, nil))
				}
				return fail(werr)
			}
		}
		if rerr != nil {
			if timedOut.Load() || errors.Is(rerr, os.ErrDeadlineExceeded) { // the idle cut (core.IdleBody) or the half hour
				return fail(NewError(408, "timeout", nil, map[string]string{"Connection": "close"}))
			}
			if rerr == io.EOF {
				if err := out.Close(); err != nil {
					return streamed{}, err
				}
				return streamed{size: size, sha: hex.EncodeToString(h.Sum(nil)), head: head}, nil
			}
			return fail(&clientGone{err: rerr})
		}
	}
}

// Receive streams one upload from the first byte to the rename; it is the whole of receive().
//
// Call it WITHOUT core.Mu (a route calls it inside core.Yield): it takes core.Locked around the
// shared state and releases it while the body streams, so no byte ever waits on the event loop
// and no event loop ever waits on a socket.
func (s *Store) Receive(uid, hash string, r *web.Request) (Received, error) {
	body := r.Body
	if body == nil {
		body = http.NoBody
	}
	// A declared length past what would be drained is not read at all: net/http sends the answer and
	// then closes, which is node's answer-then-cut without waiting for bytes that may never come.
	drain := func(limit int64) {
		if r.ContentLength <= limit {
			s.drain(core.IdleBody(r, body, drainIdle), limit)
		}
	}
	if !HashRe.MatchString(hash) {
		drain(s.maxCap)
		return Received{}, NewError(400, "bad-request", nil, nil)
	}
	var (
		e        *entryInfo
		declared MediaType
		capBytes = s.maxCap
		tmp      string
		reserved int64
		have     *fileInfo
		prepErr  error
		took     bool
	)
	core.Locked(func() {
		e = s.entry(uid)
		if e.inflight >= MaxInflight {
			prepErr = NewError(429, "busy", core.Obj{"retryAfter": float64(5)}, map[string]string{"Retry-After": "5"})
			return
		}
		e.inflight++
		took = true
		d, ok := MediaTypes[contentType(r.Header.Get("Content-Type"))]
		if !ok {
			prepErr = NewError(415, "media-type", nil, nil)
			return
		}
		declared = d
		capBytes = s.capOf(d.Kind)
		length := contentLength(r)
		if length != nil && *length > capBytes {
			// Drained up to twice the LARGEST cap: twice this kind's cap would cut a photo of
			// 5 MB off at 4 MB with a reset, and a client that hits the reset before the answer
			// reads a network error and tries again forever.
			capBytes = s.maxCap
			prepErr = NewError(413, "media-too-large", core.Obj{"maxMB": s.capMB(d.Kind)}, nil)
			return
		}
		// A file this profile already has is taken as it is, unless it is not whole: its size on
		// disk differs from what the cache knows or from what this upload declares (a reset right
		// after an upload, a damaged restore). Then these bytes, checked against the hash below,
		// replace it, instead of the damaged file being vouched for forever.
		if f := s.intact(e, hash, length); f != nil {
			have = f
			s.touch(e, hash)
			return
		}
		// Reserved before a byte is read, so two uploads at once cannot both fit into the space
		// that is only left for one.
		need := capBytes
		if length != nil {
			need = *length
		}
		if s.quotaBytes > 0 && e.bytes+e.reserved+need > s.quotaBytes {
			// Space the person already let go of may still be sitting out its grace period;
			// under pressure it gets an hour instead of two weeks.
			s.sweepLocked(uid, hourMs)
			if e.bytes+e.reserved+need > s.quotaBytes {
				prepErr = NewError(413, "media-quota", core.Obj{
					"usedMB": round1(float64(e.bytes) / mb), "quotaMB": s.limits.QuotaMB,
				}, nil)
				return
			}
		}
		e.reserved += need
		reserved = need
		ensureDir(s.dir)
		ensureDir(e.dir)
		ensureDir(filepath.Join(e.dir, ".tmp"))
		if s.limits.MinFreeMB > 0 {
			if free, ok := freeBytes(e.dir); ok && float64(free)-float64(need) < s.limits.MinFreeMB*mb {
				prepErr = NewError(507, "storage-full", nil, nil)
				return
			}
		}
		tmp = filepath.Join(e.dir, ".tmp", randHex(12))
	})
	// Whatever ends the upload, the temp file goes and the in-flight slot and the quota
	// reservation come back.
	defer func() {
		core.Locked(func() {
			if tmp != "" {
				_ = os.Remove(tmp)
			}
			if took {
				e.reserved -= reserved
				e.inflight--
			}
		})
	}()

	if prepErr != nil {
		drain(2 * capBytes)
		return Received{}, prepErr
	}
	if have != nil {
		drain(2 * capBytes)
		return Received{200, s.existedBody(hash, *have)}, nil
	}
	// The idle cut is a read deadline on a real connection; the timer inside covers a test's body.
	idle := struct {
		io.Reader
		io.Closer
	}{core.IdleBody(r, body, time.Duration(s.idleMs)*time.Millisecond), body}
	got, err := s.streamToFile(idle, tmp, capBytes, s.capMB(declared.Kind))
	if err != nil {
		// Whatever went wrong on this side — a refusal, or the disk — the rest of the body is
		// still on its way, and a request left paused would hold the connection. A client that
		// hung up has nothing left to drain.
		if !errors.Is(err, ErrClientGone) {
			drain(2 * capBytes)
		}
		return Received{}, err
	}
	var res Received
	var moved bool
	core.Locked(func() { res, moved, err = s.storeStreamed(uid, hash, e, tmp, got, declared) })
	if err != nil {
		drain(2 * capBytes)
		return Received{}, err
	}
	if moved {
		tmp = "" // renamed into place; otherwise the copy that lost the race is removed
	}
	return res, nil
}

func (s *Store) existedBody(hash string, f fileInfo) core.Obj {
	return core.Obj{"ok": true, "hash": hash, "mime": extMime[f.ext], "size": float64(f.size), "existed": true}
}

// storeStreamed checks the bytes that landed in tmp against the name, the magic bytes, the caps
// and the length, and renames the file into place (moved). Called holding core.Mu.
func (s *Store) storeStreamed(uid, hash string, e *entryInfo, tmp string, got streamed, declared MediaType) (Received, bool, error) {
	if got.sha != hash {
		return Received{}, false, NewError(400, "hash-mismatch", nil, nil)
	}
	sn, ok := SniffMedia(got.head)
	if !ok || sn.Category != declared.Category {
		return Received{}, false, NewError(415, "media-type", nil, nil)
	}
	if got.size > s.capOf(sn.Kind) {
		return Received{}, false, NewError(413, "media-too-large", core.Obj{"maxMB": s.capMB(sn.Kind)}, nil)
	}
	if sn.Ext == "mp4" || sn.Ext == "mov" {
		info, ok := mp4File(tmp, got.size)
		if !ok {
			return Received{}, false, NewError(415, "media-invalid", nil, nil)
		}
		// One second of slack: the client measures with the platform's player, which rounds.
		if info.DurationSec != nil && *info.DurationSec > s.limits.VideoSec+1 {
			return Received{}, false, NewError(413, "media-too-long", core.Obj{"maxSec": s.limits.VideoSec}, nil)
		}
	}
	// The same bytes from another device may have landed while these were streaming. The rename
	// and the cache update below are synchronous, so this check cannot be overtaken.
	if f := s.intact(e, hash, &got.size); f != nil {
		s.touch(e, hash)
		return Received{200, s.existedBody(hash, *f)}, false, nil
	}
	// The bytes are on disk before the name is, and the name before the answer (durable.js).
	if err := core.SyncFile(tmp); err != nil {
		return Received{}, false, err
	}
	if damaged, ok := e.hashes[hash]; ok {
		if damaged.ext != sn.Ext {
			_ = os.Remove(filepath.Join(e.dir, hash+"."+damaged.ext))
		}
		s.forget(e, hash)
	}
	if err := os.Rename(tmp, filepath.Join(e.dir, hash+"."+sn.Ext)); err != nil {
		return Received{}, false, err
	}
	core.SyncDir(e.dir)
	e.hashes[hash] = fileInfo{ext: sn.Ext, size: got.size}
	e.bytes += got.size
	e.count++
	// Unreferenced until the state push that names it arrives; the mark is what lets the grace
	// protect it until then, and what lets it go if that push never comes.
	if err := s.markIfUnreferenced(uid, e, hash); err != nil {
		s.log.Errorf("media: could not mark %s %s %v", e.id, hash, err)
	}
	return Received{201, core.Obj{
		"ok": true, "hash": hash, "mime": sn.Mime, "size": float64(got.size), "existed": false,
	}}, true, nil
}

// errNoSpace is ENOSPC: a full disk is the client's 507, not a logged 500.
var errNoSpace = syscall.ENOSPC
