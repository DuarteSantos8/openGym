package media

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"sync"

	"go.laravel.com/web"
)

/* Tiny synthetic media files for the media tests: just enough structure for the magic bytes and
   the MP4 box walk, built in code so the repo carries no binary fixtures and every test states
   exactly which bytes it feeds in. A port of api/test/media-samples.mjs. */

func shaOf(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func pad(n int) []byte {
	b := make([]byte, 0, n)
	if n > 0 {
		b = make([]byte, n)
		_, _ = rand.Read(b)
	}
	return b
}

func cat(parts ...[]byte) []byte {
	out := []byte{}
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func sampleJPEG(n int) []byte { return cat([]byte{0xff, 0xd8, 0xff, 0xe0}, pad(n-4)) }
func samplePNG(n int) []byte {
	return cat([]byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}, pad(n-8))
}
func sampleGIF(n int, v string) []byte { return cat([]byte("GIF"+v), pad(n-6)) }

func sampleWEBP(n int) []byte {
	b := cat([]byte("RIFF"), make([]byte, 4), []byte("WEBPVP8 "), pad(n-16))
	binary.LittleEndian.PutUint32(b[4:8], uint32(len(b)-8))
	return b
}

// sampleWAV is a 16-bit mono PCM WAV of samples samples (what the app writes for a sound of one's
// own); format 3 makes a float one, which is refused.
func sampleWAV(samples, format int) []byte {
	data := samples * 2
	b := make([]byte, 44+data)
	copy(b[0:], "RIFF")
	binary.LittleEndian.PutUint32(b[4:], uint32(36+data))
	copy(b[8:], "WAVE")
	copy(b[12:], "fmt ")
	binary.LittleEndian.PutUint32(b[16:], 16)
	binary.LittleEndian.PutUint16(b[20:], uint16(format))
	binary.LittleEndian.PutUint16(b[22:], 1)
	binary.LittleEndian.PutUint32(b[24:], 22050)
	binary.LittleEndian.PutUint32(b[28:], 44100)
	binary.LittleEndian.PutUint16(b[32:], 2)
	binary.LittleEndian.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	binary.LittleEndian.PutUint32(b[40:], uint32(data))
	return b
}

func sampleSVG() []byte {
	return []byte(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`)
}
func sampleHTML() []byte {
	return []byte(`<!doctype html><html><script>alert(1)</script></html>`)
}
func samplePDF() []byte { return []byte("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj<<>>endobj\n") }
func sampleZIP() []byte { return cat([]byte{0x50, 0x4b, 0x03, 0x04}, pad(100)) }

/* ---- EBML (WebM / Matroska) ---- */

func ebml(docType string, n int) []byte {
	el := func(id []byte, body []byte) []byte {
		return cat(id, []byte{0x80 | byte(len(body))}, body)
	}
	kids := cat(
		el([]byte{0x42, 0x86}, []byte{1}), el([]byte{0x42, 0xf7}, []byte{1}),
		el([]byte{0x42, 0xf2}, []byte{4}), el([]byte{0x42, 0xf3}, []byte{8}),
		el([]byte{0x42, 0x82}, []byte(docType)),
		el([]byte{0x42, 0x87}, []byte{4}), el([]byte{0x42, 0x85}, []byte{2}),
	)
	head := cat([]byte{0x1a, 0x45, 0xdf, 0xa3, 0x80 | byte(len(kids))}, kids)
	return cat(head, pad(n-len(head)))
}

/* ---- ISO-BMFF (MP4 / MOV / HEIC / M4A) ---- */

func mp4box(typ string, parts ...[]byte) []byte {
	body := cat(parts...)
	h := make([]byte, 8)
	binary.BigEndian.PutUint32(h[0:], uint32(8+len(body)))
	copy(h[4:], typ)
	return cat(h, body)
}

// box64 is size = 1 and a 64-bit size after the type, which is how a camera writes an mdat over 4 GB.
func box64(typ string, body []byte) []byte {
	h := make([]byte, 16)
	binary.BigEndian.PutUint32(h[0:], 1)
	copy(h[4:], typ)
	binary.BigEndian.PutUint64(h[8:], uint64(16+len(body)))
	return cat(h, body)
}

func ftyp(brand string) []byte {
	return mp4box("ftyp", []byte(brand), make([]byte, 4), []byte("isommp41"))
}

func mvhd(version int, timescale, duration int64) []byte {
	if version == 1 {
		b := make([]byte, 112)
		b[0] = 1
		binary.BigEndian.PutUint32(b[20:], uint32(timescale))
		binary.BigEndian.PutUint64(b[24:], uint64(duration))
		return mp4box("mvhd", b)
	}
	b := make([]byte, 100)
	binary.BigEndian.PutUint32(b[12:], uint32(timescale))
	binary.BigEndian.PutUint32(b[16:], uint32(duration))
	return mp4box("mvhd", b)
}

func mehd(duration int64) []byte {
	b := make([]byte, 8)
	binary.BigEndian.PutUint32(b[4:], uint32(duration))
	return mp4box("mehd", b)
}

// mp4opt is a structurally valid MP4/MOV: ftyp, then moov (mvhd + an empty trak) and mdat in either
// order. seconds is written as mvhd's duration at timescale.
type mp4opt struct {
	brand     string
	seconds   float64
	timescale int64
	version   int
	moovAtEnd bool
	mdatBytes int
	moovPad   int
	extraMoov [][]byte
	bigMdat   bool
}

func newMP4() mp4opt {
	return mp4opt{brand: "isom", seconds: 5, timescale: 1000, mdatBytes: 2000}
}

func sampleMP4(o mp4opt) []byte {
	parts := [][]byte{
		mvhd(o.version, o.timescale, int64(0.5+o.seconds*float64(o.timescale))),
		mp4box("trak", mp4box("tkhd", make([]byte, 84))),
	}
	parts = append(parts, o.extraMoov...)
	if o.moovPad > 0 {
		parts = append(parts, mp4box("free", make([]byte, o.moovPad)))
	}
	moov := mp4box("moov", parts...)
	var mdat []byte
	if o.bigMdat {
		mdat = box64("mdat", pad(o.mdatBytes))
	} else {
		mdat = mp4box("mdat", pad(o.mdatBytes))
	}
	if o.moovAtEnd {
		return cat(ftyp(o.brand), mdat, moov)
	}
	return cat(ftyp(o.brand), moov, mdat)
}

/* ---- a request stand-in for Receive ---- */

// chunkBody is what Receive reads off a request: data sent in chunk pieces, optionally ending in a
// connection error after `after` reads.
type chunkBody struct {
	data  []byte
	pos   int
	chunk int
	reads int
	after int // >0: the client hangs up after that many reads
}

func (b *chunkBody) Read(p []byte) (int, error) {
	if b.after > 0 && b.reads >= b.after {
		return 0, errors.New("connection reset by peer")
	}
	if b.pos >= len(b.data) {
		return 0, io.EOF
	}
	b.reads++
	n := b.chunk
	if n <= 0 {
		n = 64 * 1024
	}
	if rest := len(b.data) - b.pos; rest < n {
		n = rest
	}
	if len(p) < n {
		n = len(p)
	}
	copy(p, b.data[b.pos:b.pos+n])
	b.pos += n
	return n, nil
}

func (b *chunkBody) Close() error { return nil }

// stallBody sends `pre` bytes and then stops, until the store closes it (or forever).
type stallBody struct {
	data    []byte
	pos     int
	pre     int
	started chan struct{}
	done    chan struct{}
	once    sync.Once
	closed  sync.Once
}

func newStall(data []byte, pre int) *stallBody {
	return &stallBody{data: data, pre: pre, started: make(chan struct{}), done: make(chan struct{})}
}

func (b *stallBody) Read(p []byte) (int, error) {
	b.once.Do(func() { close(b.started) })
	if b.pos < b.pre {
		n := copy(p, b.data[b.pos:b.pre])
		b.pos += n
		return n, nil
	}
	<-b.done
	return 0, errors.New("aborted")
}

func (b *stallBody) Close() error {
	b.closed.Do(func() { close(b.done) })
	return nil
}

func withBody(body io.ReadCloser, declare string, length int64) *web.Request {
	h := http.Header{}
	if declare != "" {
		h.Set("Content-Type", declare)
	}
	return &web.Request{Request: &http.Request{Method: http.MethodPut, Header: h, Body: body, ContentLength: length}}
}

// fakeReq is fakeReq(bytes): the declared type, and the real length.
func fakeReq(data []byte, declare string) *web.Request {
	return fakeReqChunk(data, declare, 0)
}

// fakeReqChunk sends the bytes in chunk pieces (0: 64 KB).
func fakeReqChunk(data []byte, declare string, chunk int) *web.Request {
	return withBody(&chunkBody{data: data, chunk: chunk}, declare, int64(len(data)))
}

// fakeReqNoLen is chunked encoding: the request declares no length.
func fakeReqNoLen(data []byte, declare string) *web.Request {
	return withBody(&chunkBody{data: data}, declare, -1)
}
