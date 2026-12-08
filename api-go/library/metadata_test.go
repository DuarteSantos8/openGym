// Ported from api/test/library-unit.test.js: the "metadata: ..." case. The fixtures are the same
// bytes the JS test builds, from api/test/media-samples.mjs for the WAV and the MP4.
package library

import (
	"encoding/binary"
	"math"
	"os"
	"path/filepath"
	"testing"
)

// wavBytes is media-samples.mjs wav(samples, format): 16-bit mono PCM at 22050 Hz.
func wavBytes(samples int) []byte {
	data := samples * 2
	b := make([]byte, 44+data)
	copy(b[0:], "RIFF")
	binary.LittleEndian.PutUint32(b[4:], uint32(36+data))
	copy(b[8:], "WAVE")
	copy(b[12:], "fmt ")
	binary.LittleEndian.PutUint32(b[16:], 16)
	binary.LittleEndian.PutUint16(b[20:], 1)
	binary.LittleEndian.PutUint16(b[22:], 1)
	binary.LittleEndian.PutUint32(b[24:], 22050)
	binary.LittleEndian.PutUint32(b[28:], 44100)
	binary.LittleEndian.PutUint16(b[32:], 2)
	binary.LittleEndian.PutUint16(b[34:], 16)
	copy(b[36:], "data")
	binary.LittleEndian.PutUint32(b[40:], uint32(data))
	return b
}

// box is media-samples.mjs box(type, ...parts).
func box(boxType string, parts ...[]byte) []byte {
	body := concat(parts...)
	b := make([]byte, 8, 8+len(body))
	binary.BigEndian.PutUint32(b[0:], uint32(8+len(body)))
	copy(b[4:], boxType)
	return append(b, body...)
}

// mp4Bytes is an ftyp, a moov (mvhd, an empty trak) and an mdat: what the box walk is asked about.
func mp4Bytes(extraMoov ...[]byte) []byte {
	moov := [][]byte{box("mvhd", make([]byte, 100)), box("trak", box("tkhd", make([]byte, 84)))}
	moov = append(moov, extraMoov...)
	return concat(
		box("ftyp", []byte("isom"), make([]byte, 4), []byte("isommp41")),
		box("moov", concat(moov...)),
		box("mdat", make([]byte, 2000)),
	)
}

func concat(parts ...[]byte) []byte {
	var out []byte
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func TestMetadataExifXMPTextChunksGIFCommentsWAVTagsAndMP4BoxesAreFound(t *testing.T) {
	jfif := []byte{0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2, 0xff, 0xd9}
	exif := []byte{0xff, 0xd8, 0xff, 0xe1, 0, 4, 0, 0, 0xff, 0xda}
	if !JPEGClean(jfif) {
		t.Fatal("a plain JFIF is clean")
	}
	if JPEGClean(exif) {
		t.Fatal("APP1 (Exif) was not found")
	}

	chunk := func(id string, data []byte) []byte {
		b := make([]byte, 12+len(data))
		binary.BigEndian.PutUint32(b[0:], uint32(len(data)))
		copy(b[4:], id)
		copy(b[8:], data)
		return b
	}
	pngSig := []byte{0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a}
	if !PNGClean(concat(pngSig, chunk("IHDR", make([]byte, 13)), chunk("IEND", nil))) {
		t.Fatal("a plain PNG is clean")
	}
	if PNGClean(concat(pngSig, chunk("tEXt", []byte("Author\x00me")), chunk("IEND", nil))) {
		t.Fatal("a tEXt chunk was not found")
	}

	riff := func(chunks ...[]byte) []byte {
		body := concat(chunks...)
		b := concat([]byte("RIFF"), make([]byte, 4), []byte("WEBP"), body)
		binary.LittleEndian.PutUint32(b[4:], uint32(len(b)-8))
		return b
	}
	wc := func(id string, n int) []byte {
		b := make([]byte, 8+n)
		copy(b[0:], id)
		binary.LittleEndian.PutUint32(b[4:], uint32(n))
		return b
	}
	if !WebPClean(riff(wc("VP8 ", 10))) {
		t.Fatal("a plain WebP is clean")
	}
	if WebPClean(riff(wc("VP8X", 10), wc("EXIF", 4), wc("VP8 ", 10))) {
		t.Fatal("an EXIF chunk was not found")
	}

	gifHead := concat([]byte("GIF89a"), []byte{1, 0, 1, 0, 0, 0, 0})
	img := []byte{0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0}
	if !GIFClean(concat(gifHead, img, []byte{0x3b})) {
		t.Fatal("a plain GIF is clean")
	}
	if GIFClean(concat(gifHead, []byte{0x21, 0xfe, 3, 0x61, 0x62, 0x63, 0}, img, []byte{0x3b})) {
		t.Fatal("a comment extension was not found")
	}

	sec, ok := WAVInfo(wavBytes(22050))
	if !ok || math.Abs(sec-1) >= 0.01 {
		t.Fatalf("a one second WAV: ok %v, sec %v", ok, sec)
	}
	tagged := concat(wavBytes(100), []byte("LIST\x04\x00\x00\x00INFO"))
	if _, ok := WAVInfo(tagged); ok {
		t.Fatal("a WAV with a LIST chunk was accepted")
	}

	// MP4: a clean one, and one with a udta box under moov.
	dir := t.TempDir()
	check := func(bytes []byte) bool {
		f := filepath.Join(dir, "x.mp4")
		if err := os.WriteFile(f, bytes, 0o600); err != nil {
			t.Fatal(err)
		}
		fh, err := os.Open(f)
		if err != nil {
			t.Fatal(err)
		}
		defer fh.Close()
		return MP4Clean(fh, int64(len(bytes)))
	}
	if !check(mp4Bytes()) {
		t.Fatal("a clean MP4 is clean")
	}
	if check(mp4Bytes(box("udta", []byte("©xyz+47.3+008.5/")))) {
		t.Fatal("a udta box was not found")
	}
	if !check(mp4Bytes(box("free", make([]byte, 16)))) {
		t.Fatal("what scrubMp4 leaves behind is clean")
	}
}

func TestCheckShareableRefusals(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, b []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	exif := write("a.jpg", []byte{0xff, 0xd8, 0xff, 0xe1, 0, 4, 0, 0, 0xff, 0xda})
	err := CheckShareable(exif, "image/jpeg", 0, 30)
	if le := asLibraryError(err); le == nil || le.Status != 422 || le.Code != "media-metadata" {
		t.Fatalf("a JPEG with Exif: got %v", err)
	}
	if err := CheckShareable(write("b.jpg", []byte{0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda}), "image/jpeg", 0, 30); err != nil {
		t.Fatalf("a clean JPEG: %v", err)
	}
	if le := asLibraryError(CheckShareable(exif, "video/webm", 0, 30)); le == nil || le.Code != "media-webm" {
		t.Fatalf("a WebM: got %v", CheckShareable(exif, "video/webm", 0, 30))
	}
	long := write("c.wav", wavBytes(44100)) // two seconds
	le := asLibraryError(CheckShareable(long, "audio/wav", 0, 1))
	if le == nil || le.Status != 413 || le.Code != "media-too-long" {
		t.Fatalf("a two second sound against one: %v", le)
	}
	if got := le.Extra["maxSec"]; got != 1.0 {
		t.Fatalf("maxSec: got %v", got)
	}
	if err := CheckShareable(long, "audio/wav", 0, 30); err != nil {
		t.Fatalf("a sound within the limit: %v", err)
	}
}
