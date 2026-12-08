/*
Receive: one upload from the first byte to the rename. In-process, so the state it leaves behind

	on every way out can be looked at directly. A video may be 40 MB: the bytes must stream to disk,
	never collect in memory. And whatever ends an upload — success, refusal, a client hanging up, a
	stall — the temp file goes, and the in-flight slot and the quota reservation come back.
*/
package media

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"

	"app/core"
)

type quietLogger struct{}

func (quietLogger) Errorf(string, ...any) {}
func (quietLogger) Warnf(string, ...any)  {}

type recvHarness struct {
	dir   string
	store *Store
}

func emptyEnv(string) string { return "" }

func setupRecv(t *testing.T, tweak func(*Limits), idleMs int64) *recvHarness {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "uploads")
	l := MediaLimits(emptyEnv)
	l.MinFreeMB = 0
	if tweak != nil {
		tweak(&l)
	}
	store := NewStore(Options{Dir: dir, Limits: &l, IdleMs: idleMs, Log: quietLogger{}})
	return &recvHarness{dir: dir, store: store}
}

func (h *recvHarness) tmpFiles(uid string) []string {
	des, err := os.ReadDir(filepath.Join(h.dir, uid, ".tmp"))
	if err != nil {
		return nil
	}
	var out []string
	for _, d := range des {
		out = append(out, d.Name())
	}
	return out
}

func (h *recvHarness) files(uid string) []string {
	des, err := os.ReadDir(filepath.Join(h.dir, uid))
	if err != nil {
		return nil
	}
	var out []string
	for _, d := range des {
		if !strings.HasPrefix(d.Name(), ".") {
			out = append(out, d.Name())
		}
	}
	sort.Strings(out)
	return out
}

func assertAPIError(t *testing.T, err error, status int, code string) *core.APIError {
	t.Helper()
	var ae *core.APIError
	if !errors.As(err, &ae) {
		t.Fatalf("error %v is not a media refusal", err)
	}
	if ae.Status != status || core.Str(ae.Body, "code") != code {
		t.Fatalf("got %d %v, want %d %s", ae.Status, ae.Body, status, code)
	}
	return ae
}

func assertBody(t *testing.T, got, want core.Obj) {
	t.Helper()
	g, _ := core.Marshal(got)
	w, _ := core.Marshal(want)
	if string(g) != string(w) {
		t.Fatalf("got %s, want %s", g, w)
	}
}

// genBody is a 30 MB upload made of fresh buffers, never held: a receiver that kept them would
// have to ask for more than one at a time, which this refuses to give.
type genBody struct {
	head    []byte
	headPos int
	chunk   int
	bodyLen int
	sent    int
}

const genChunk = 64 * 1024

func (g *genBody) Read(p []byte) (int, error) {
	if len(p) > 1<<20 {
		return 0, fmt.Errorf("a %d byte read would buffer the upload", len(p))
	}
	if g.headPos < len(g.head) {
		n := copy(p, g.head[g.headPos:])
		g.headPos += n
		return n, nil
	}
	if g.sent >= g.bodyLen {
		return 0, io.EOF
	}
	n := g.chunk
	if rest := g.bodyLen - g.sent; rest < n {
		n = rest
	}
	if len(p) < n {
		n = len(p)
	}
	fill := byte((g.sent / genChunk * 7) & 0xff)
	for i := 0; i < n; i++ {
		p[i] = fill
	}
	g.sent += n
	return n, nil
}

func (g *genBody) Close() error { return nil }

func TestReceiveStreams30MBWithoutBuffering(t *testing.T) {
	h := setupRecv(t, nil, 0)
	// A real MP4 head so the whole path runs, sniff and box walk included.
	o := newMP4()
	o.seconds, o.mdatBytes = 20, 0
	head := sampleMP4(o)
	const total = 30 * 1024 * 1024
	bodyLen := total - len(head)
	// mdat's size field has to cover what follows it for MP4Info to accept the file.
	binary.BigEndian.PutUint32(head[len(head)-8:], uint32(8+bodyLen))

	hsh := sha256.New()
	hsh.Write(head)
	nChunks := (bodyLen + genChunk - 1) / genChunk
	for i := 0; i < nChunks; i++ {
		n := genChunk
		if rest := bodyLen - i*genChunk; rest < n {
			n = rest
		}
		buf := make([]byte, n)
		for j := range buf {
			buf[j] = byte((i * 7) & 0xff)
		}
		hsh.Write(buf)
	}
	hash := hex.EncodeToString(hsh.Sum(nil))

	gen := &genBody{head: head, chunk: genChunk, bodyLen: bodyLen}
	res, err := h.store.Receive("u1", hash, withBody(gen, "video/mp4", total))
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != 201 || core.Num(res.Body, "size") != total {
		t.Fatalf("got %d %v", res.Status, res.Body)
	}
	st, err := os.Stat(filepath.Join(h.dir, "u1", hash+".mp4"))
	if err != nil || st.Size() != total {
		t.Fatalf("stored %v %v", st, err)
	}
}

func TestReceiveClientHangsUp(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.QuotaMB = 1 }, 0)
	bytes := sampleJPEG(500000)
	body := &chunkBody{data: bytes, chunk: 65536, after: 3}
	if _, err := h.store.Receive("u1", shaOf(bytes), withBody(body, "image/jpeg", int64(len(bytes)))); !errors.Is(err, ErrClientGone) {
		t.Fatalf("got %v, want the client gone", err)
	}
	if len(h.tmpFiles("u1")) != 0 || len(h.files("u1")) != 0 {
		t.Fatalf("left %v %v", h.tmpFiles("u1"), h.files("u1"))
	}
	// The reservation came back: a file that needs almost the whole quota fits.
	full := sampleJPEG(1000000)
	res, err := h.store.Receive("u1", shaOf(full), fakeReq(full, "image/jpeg"))
	if err != nil || res.Status != 201 {
		t.Fatalf("got %v %v", res.Status, err)
	}
	// And the slot: two more at once are both taken.
	h2 := setupRecv(t, nil, 0)
	a, b := sampleJPEG(1000), sampleJPEG(1000)
	statuses := make([]int, 2)
	var wg sync.WaitGroup
	for i, bytes := range [][]byte{a, b} {
		wg.Add(1)
		go func(i int, bytes []byte) {
			defer wg.Done()
			res, err := h2.store.Receive("u1", shaOf(bytes), fakeReq(bytes, "image/jpeg"))
			if err == nil {
				statuses[i] = res.Status
			}
		}(i, bytes)
	}
	wg.Wait()
	if statuses[0] != 201 || statuses[1] != 201 {
		t.Fatalf("got %v", statuses)
	}
}

func TestReceiveIdleTimeout(t *testing.T) {
	h := setupRecv(t, nil, 80)
	bytes := sampleJPEG(200000)
	body := newStall(bytes, 65536)
	_, err := h.store.Receive("u1", shaOf(bytes), withBody(body, "image/jpeg", int64(len(bytes))))
	assertAPIError(t, err, 408, "timeout")
	if len(h.tmpFiles("u1")) != 0 {
		t.Fatalf("left %v", h.tmpFiles("u1"))
	}
}

func TestReceiveNoLengthCappedWhileStreaming(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.ImageMB = 0.1 }, 0)
	bytes := sampleJPEG(300000)
	_, err := h.store.Receive("u1", shaOf(bytes), fakeReqNoLen(bytes, "image/jpeg"))
	ae := assertAPIError(t, err, 413, "media-too-large")
	if core.Num(ae.Body, "maxMB") != 0.1 {
		t.Fatalf("maxMB %v", ae.Body["maxMB"])
	}
	if len(h.tmpFiles("u1")) != 0 {
		t.Fatalf("left %v", h.tmpFiles("u1"))
	}
	assertBody(t, h.store.Usage("u1"), core.Obj{"bytes": float64(0), "count": float64(0), "quotaBytes": float64(200 * mb)})
}

func TestReceiveDeclaredLengthOverCap(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.ImageMB = 0.1 }, 0)
	bytes := sampleJPEG(300000)
	_, err := h.store.Receive("u1", shaOf(bytes), fakeReq(bytes, "image/jpeg"))
	assertAPIError(t, err, 413, "media-too-large")
	if _, err := os.Stat(filepath.Join(h.dir, "u1", ".tmp")); !os.IsNotExist(err) {
		t.Fatal("a temp folder was opened")
	}
}

func TestReceiveStoresAFileAsWhatItIs(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.ImageMB = 0.01; l.GifMB = 1 }, 0)
	small := sampleJPEG(5000)
	res, err := h.store.Receive("u1", shaOf(small), fakeReq(small, "image/gif"))
	if err != nil {
		t.Fatal(err)
	}
	assertBody(t, res.Body, core.Obj{"ok": true, "hash": shaOf(small), "mime": "image/jpeg", "size": float64(5000), "existed": false})
	if got := h.files("u1"); len(got) != 1 || got[0] != shaOf(small)+".jpg" {
		t.Fatalf("got %v", got)
	}
	big := sampleJPEG(50000)
	_, err = h.store.Receive("u1", shaOf(big), fakeReq(big, "image/gif"))
	ae := assertAPIError(t, err, 413, "media-too-large")
	if core.Num(ae.Body, "maxMB") != 0.01 {
		t.Fatalf("maxMB %v", ae.Body["maxMB"])
	}
}

func TestReceiveRefusesWhatTheBytesAreNot(t *testing.T) {
	h := setupRecv(t, nil, 0)
	vid := sampleMP4(newMP4())
	_, err := h.store.Receive("u1", shaOf(vid), fakeReq(vid, "image/jpeg"))
	assertAPIError(t, err, 415, "media-type")
	svg := sampleSVG()
	for _, declare := range []string{"image/png", "image/svg+xml", "text/html"} {
		_, err = h.store.Receive("u1", shaOf(svg), fakeReq(svg, declare))
		assertAPIError(t, err, 415, "media-type")
	}
	if len(h.files("u1")) != 0 || len(h.tmpFiles("u1")) != 0 {
		t.Fatalf("left %v %v", h.files("u1"), h.tmpFiles("u1"))
	}
}

func TestReceiveHashMismatch(t *testing.T) {
	h := setupRecv(t, nil, 0)
	bytes := sampleJPEG(1000)
	_, err := h.store.Receive("u1", strings.Repeat("f", 64), fakeReq(bytes, "image/jpeg"))
	assertAPIError(t, err, 400, "hash-mismatch")
	if len(h.files("u1")) != 0 || len(h.tmpFiles("u1")) != 0 {
		t.Fatalf("left %v %v", h.files("u1"), h.tmpFiles("u1"))
	}
}

func TestReceiveVideos(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.VideoSec = 60 }, 0)
	ok := newMP4()
	ok.seconds = 61 // one second of slack for rounding
	okBytes := sampleMP4(ok)
	res, err := h.store.Receive("u1", shaOf(okBytes), fakeReq(okBytes, "video/mp4"))
	if err != nil || res.Status != 201 {
		t.Fatalf("61 s: %v %v", res.Status, err)
	}
	long := newMP4()
	long.seconds = 62
	lb := sampleMP4(long)
	_, err = h.store.Receive("u1", shaOf(lb), fakeReq(lb, "video/mp4"))
	ae := assertAPIError(t, err, 413, "media-too-long")
	if core.Num(ae.Body, "maxSec") != 60 {
		t.Fatalf("maxSec %v", ae.Body["maxSec"])
	}
	broken := cat(ftyp("isom"), mp4box("mdat", make([]byte, 100)))
	_, err = h.store.Receive("u1", shaOf(broken), fakeReq(broken, "video/mp4"))
	assertAPIError(t, err, 415, "media-invalid")

	mov := newMP4()
	mov.brand, mov.seconds = "qt  ", 10
	mb := sampleMP4(mov)
	res, err = h.store.Receive("u1", shaOf(mb), fakeReq(mb, "video/mp4"))
	if err != nil || core.Str(res.Body, "mime") != "video/quicktime" {
		t.Fatalf("mov: %v %v", res.Body, err)
	}
	webm := ebml("webm", 5000)
	res, err = h.store.Receive("u1", shaOf(webm), fakeReq(webm, "video/webm"))
	if err != nil || core.Str(res.Body, "mime") != "video/webm" {
		t.Fatalf("webm: %v %v", res.Body, err)
	}
	var exts []string
	for _, n := range h.files("u1") {
		exts = append(exts, strings.Split(n, ".")[1])
	}
	sort.Strings(exts)
	if strings.Join(exts, ",") != "mov,mp4,webm" {
		t.Fatalf("got %v", exts)
	}
}

func TestReceiveExistingFileCountedOnce(t *testing.T) {
	h := setupRecv(t, nil, 0)
	bytes := samplePNG(4000)
	first, err := h.store.Receive("u1", shaOf(bytes), fakeReq(bytes, "image/png"))
	if err != nil || first.Status != 201 {
		t.Fatalf("first: %v %v", first.Status, err)
	}
	again, err := h.store.Receive("u1", shaOf(bytes), fakeReq(bytes, "image/png"))
	if err != nil {
		t.Fatal(err)
	}
	if again.Status != 200 {
		t.Fatalf("again: %d", again.Status)
	}
	assertBody(t, again.Body, core.Obj{"ok": true, "hash": shaOf(bytes), "mime": "image/png", "size": float64(4000), "existed": true})
	assertBody(t, h.store.Usage("u1"), core.Obj{"bytes": float64(4000), "count": float64(1), "quotaBytes": float64(200 * mb)})

	// The same bytes from two devices at once: one file, counted once.
	both := sampleJPEG(300000)
	got := make([]int, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			res, err := h.store.Receive("u2", shaOf(both), fakeReqChunk(both, "image/jpeg", 4096))
			if err == nil {
				got[i] = res.Status
			}
		}(i)
	}
	wg.Wait()
	sort.Ints(got)
	if got[0] != 200 || got[1] != 201 {
		t.Fatalf("got %v", got)
	}
	assertBody(t, h.store.Usage("u2"), core.Obj{"bytes": float64(300000), "count": float64(1), "quotaBytes": float64(200 * mb)})
	if len(h.tmpFiles("u2")) != 0 {
		t.Fatalf("left %v", h.tmpFiles("u2"))
	}
}

func TestReceiveThirdUploadIsBusy(t *testing.T) {
	h := setupRecv(t, nil, 0)
	a := newStall(sampleJPEG(100000), 0)
	b := newStall(sampleJPEG(100000), 0)
	var wg sync.WaitGroup
	var ea, eb error
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, ea = h.store.Receive("u1", strings.Repeat("a", 64), withBody(a, "image/jpeg", 100000))
	}()
	go func() {
		defer wg.Done()
		_, eb = h.store.Receive("u1", strings.Repeat("b", 64), withBody(b, "image/jpeg", 100000))
	}()
	<-a.started
	<-b.started
	c := sampleJPEG(1000)
	_, err := h.store.Receive("u1", shaOf(c), fakeReq(c, "image/jpeg"))
	ae := assertAPIError(t, err, 429, "busy")
	if core.Num(ae.Body, "retryAfter") != 5 || ae.Headers["Retry-After"] != "5" {
		t.Fatalf("got %v %v", ae.Body, ae.Headers)
	}
	// Another profile is not affected.
	res, err := h.store.Receive("u2", shaOf(c), fakeReq(c, "image/jpeg"))
	if err != nil || res.Status != 201 {
		t.Fatalf("u2: %v %v", res.Status, err)
	}
	a.Close()
	b.Close()
	wg.Wait()
	if !errors.Is(ea, ErrClientGone) || !errors.Is(eb, ErrClientGone) {
		t.Fatalf("got %v %v", ea, eb)
	}
	if res, err := h.store.Receive("u1", shaOf(c), fakeReq(c, "image/jpeg")); err != nil || res.Status != 201 {
		t.Fatalf("the slots did not come back: %v %v", res.Status, err)
	}
}

func TestReceiveRefusalIsDrainedUpToTwiceTheLargestCap(t *testing.T) {
	core.Mu.Lock() // Discard is called holding Mu, as a route does
	defer core.Mu.Unlock()
	h := setupRecv(t, func(l *Limits) {
		l.ImageMB, l.GifMB, l.AudioMB = 0.001, 0.001, 0.001
		l.VideoMB = 0.01
	}, 0)
	small := sampleJPEG(15000) // under 2 × 10 KB: read to its end
	sb := &chunkBody{data: small}
	h.store.Discard(withBody(sb, "image/jpeg", int64(len(small))))
	if sb.pos != len(small) {
		t.Fatalf("read %d of %d bytes", sb.pos, len(small))
	}
	big := sampleJPEG(200000) // far over, sent chunked: cut off at the cap, not read to the end
	bb := &chunkBody{data: big, chunk: 4096}
	h.store.Discard(withBody(bb, "image/jpeg", -1))
	if bb.pos != int(2*h.store.maxCap) {
		t.Fatalf("read %d bytes, want the %d byte cap", bb.pos, 2*h.store.maxCap)
	}
	// Declared far over: not read at all, so the answer never waits on bytes that may not come.
	db := &chunkBody{data: big, chunk: 4096}
	h.store.Discard(withBody(db, "image/jpeg", int64(len(big))))
	if db.pos != 0 {
		t.Fatalf("read %d bytes of a declared-oversize body, want 0", db.pos)
	}
}

func TestReceiveDiskFloor(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.MinFreeMB = 1e9 }, 0)
	bytes := sampleJPEG(1000)
	_, err := h.store.Receive("u1", shaOf(bytes), fakeReq(bytes, "image/jpeg"))
	assertAPIError(t, err, 507, "storage-full")
	if len(h.tmpFiles("u1")) != 0 {
		t.Fatalf("left %v", h.tmpFiles("u1"))
	}
}

func TestReceiveSoundOfOnesOwn(t *testing.T) {
	h := setupRecv(t, func(l *Limits) { l.AudioMB = 0.05 }, 0)
	snd := sampleWAV(2205, 1)
	res, err := h.store.Receive("u1", shaOf(snd), fakeReq(snd, "audio/wav"))
	if err != nil || core.Str(res.Body, "mime") != "audio/wav" {
		t.Fatalf("%v %v", res.Body, err)
	}
	if got := h.files("u1"); len(got) != 1 || got[0] != shaOf(snd)+".wav" {
		t.Fatalf("got %v", got)
	}
	// Declared as a picture, it is refused: a sound is its own category.
	other := sampleWAV(1000, 1)
	_, err = h.store.Receive("u1", shaOf(other), fakeReq(other, "image/jpeg"))
	assertAPIError(t, err, 415, "media-type")
	big := sampleWAV(40000, 1)
	_, err = h.store.Receive("u1", shaOf(big), fakeReq(big, "audio/wav"))
	assertAPIError(t, err, 413, "media-too-large")
}
