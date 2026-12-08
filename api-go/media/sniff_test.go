/*
What the server stores is decided by the first bytes of a file and nothing else: not its name,

	not the Content-Type the client declared. Eight types pass; SVG and HTML — the two that would
	run in the app's origin if a browser were ever talked into rendering them — and everything else
	do not. MP4Info is the one place the server looks deeper, to read a video's length off its
	headers without loading it.
*/
package media

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func head64(b []byte) []byte {
	if len(b) > 64 {
		return b[:64]
	}
	return b
}

func kindOf(b []byte) (MediaType, bool) { return SniffMedia(head64(b)) }

func assertSniff(t *testing.T, b []byte, want MediaType, label string) {
	t.Helper()
	got, ok := kindOf(b)
	if !ok {
		t.Fatalf("%s: not recognised", label)
	}
	if got != want {
		t.Fatalf("%s: got %+v, want %+v", label, got, want)
	}
}

func assertRefused(t *testing.T, b []byte, label string) {
	t.Helper()
	if got, ok := kindOf(b); ok {
		t.Fatalf("%s: accepted as %+v", label, got)
	}
}

func TestSniffEightStoredTypes(t *testing.T) {
	assertSniff(t, sampleJPEG(1000), MediaTypes["image/jpeg"], "jpeg")
	assertSniff(t, samplePNG(1000), MediaTypes["image/png"], "png")
	assertSniff(t, sampleWEBP(1000), MediaTypes["image/webp"], "webp")
	assertSniff(t, sampleGIF(1000, "89a"), MediaTypes["image/gif"], "gif89a")
	assertSniff(t, sampleGIF(1000, "87a"), MediaTypes["image/gif"], "gif87a")
	assertSniff(t, sampleMP4(newMP4()), MediaTypes["video/mp4"], "mp4")

	qt := newMP4()
	qt.brand = "qt  "
	assertSniff(t, sampleMP4(qt), MediaTypes["video/quicktime"], "mov")
	assertSniff(t, ebml("webm", 400), MediaTypes["video/webm"], "webm")
	assertSniff(t, sampleWAV(2205, 1), MediaTypes["audio/wav"], "wav")

	if len(MediaTypes) != 8 {
		t.Fatalf("MEDIA_TYPES has %d types, want 8", len(MediaTypes))
	}
}

func TestSniffMP4Brands(t *testing.T) {
	for _, brand := range []string{"isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42",
		"avc1", "M4V ", "M4VP", "dash", "mmp4", "MSNV", "3gp4", "3gp5", "3gp6", "3g2a"} {
		o := newMP4()
		o.brand = brand
		if got, ok := kindOf(sampleMP4(o)); !ok || got.Mime != "video/mp4" {
			t.Fatalf("brand %q: got %+v %v", brand, got, ok)
		}
	}
	for _, brand := range []string{"abcd", "iso9", "mp71", "crx "} {
		o := newMP4()
		o.brand = brand
		assertRefused(t, sampleMP4(o), brand)
	}
}

func TestSniffHEICAndAVIFRefused(t *testing.T) {
	for _, brand := range []string{"heic", "heix", "heim", "heis", "hevc", "mif1", "msf1", "avif", "avis"} {
		o := newMP4()
		o.brand = brand
		assertRefused(t, sampleMP4(o), brand)
	}
}

func TestSniffEverythingElseRefused(t *testing.T) {
	assertRefused(t, sampleSVG(), "svg")
	assertRefused(t, sampleHTML(), "html")
	assertRefused(t, samplePDF(), "pdf")
	assertRefused(t, sampleZIP(), "zip")
	m4a := newMP4()
	m4a.brand = "M4A "
	assertRefused(t, sampleMP4(m4a), "m4a")
	assertRefused(t, ebml("matroska", 400), "matroska")
	assertRefused(t, []byte("BM"+string(make([]byte, 60))), "bmp")
	assertRefused(t, []byte{0x49, 0x49, 0x2a, 0x00, 1, 2, 3, 4}, "tiff")
	assertRefused(t, []byte{0, 0, 1, 0, 1, 0}, "ico")
	assertRefused(t, []byte{}, "empty")
	assertRefused(t, []byte{0xff, 0xd8}, "truncated jpeg")
}

func TestSniffWAVOnlyAsPlainPCM(t *testing.T) {
	assertRefused(t, sampleWAV(100, 3), "float wav")
	odd := sampleWAV(2205, 1)
	copy(odd[12:], "LIST")
	assertRefused(t, odd, "no fmt first")
}

/* ---------------- MP4Info ---------------- */

func infoOf(t *testing.T, bytes []byte) (MP4, bool) {
	t.Helper()
	f := filepath.Join(t.TempDir(), "f.mp4")
	if err := os.WriteFile(f, bytes, 0o600); err != nil {
		t.Fatal(err)
	}
	return mp4File(f, int64(len(bytes)))
}

func durationOf(t *testing.T, bytes []byte) *float64 {
	t.Helper()
	info, ok := infoOf(t, bytes)
	if !ok {
		return nil
	}
	return info.DurationSec
}

func assertDuration(t *testing.T, bytes []byte, want float64, label string) {
	t.Helper()
	d := durationOf(t, bytes)
	if d == nil || *d != want {
		t.Fatalf("%s: duration %v, want %v", label, d, want)
	}
}

func TestMP4InfoReadsMvhd(t *testing.T) {
	o := newMP4()
	o.seconds = 12.5
	info, ok := infoOf(t, sampleMP4(o))
	if !ok || info.Brand != "isom" || info.DurationSec == nil || *info.DurationSec != 12.5 {
		t.Fatalf("version 0: %+v %v", info, ok)
	}

	v1 := newMP4()
	v1.version, v1.seconds, v1.timescale = 1, 42, 90000
	assertDuration(t, sampleMP4(v1), 42, "version 1")

	mov := newMP4()
	mov.brand, mov.seconds, mov.timescale = "qt  ", 61, 600
	if d := durationOf(t, sampleMP4(mov)); d == nil || *d != 61 {
		t.Fatalf("mov: %v", d)
	}
}

func TestMP4InfoFindsMoovAtTheEnd(t *testing.T) {
	o := newMP4()
	o.moovAtEnd, o.seconds, o.mdatBytes = true, 30, 200000
	assertDuration(t, sampleMP4(o), 30, "moov after mdat")

	big := newMP4()
	big.moovAtEnd, big.seconds, big.bigMdat = true, 7, true
	assertDuration(t, sampleMP4(big), 7, "moov behind a 64-bit mdat")
}

func TestMP4InfoFragmentAndUnknownLength(t *testing.T) {
	frag := newMP4()
	frag.seconds = 0
	frag.extraMoov = [][]byte{mp4box("mvex", mehd(95000))}
	assertDuration(t, sampleMP4(frag), 95, "mehd")

	none := newMP4()
	none.seconds = 0
	if d := durationOf(t, sampleMP4(none)); d != nil {
		t.Fatalf("no length anywhere: %v", d)
	}
}

func TestMP4InfoRefusesBrokenFiles(t *testing.T) {
	noMoov := cat(ftyp("isom"), mp4box("mdat", make([]byte, 100)))
	if _, ok := infoOf(t, noMoov); ok {
		t.Fatal("no moov accepted")
	}
	noMvhd := cat(ftyp("isom"), mp4box("moov", mp4box("trak", make([]byte, 20))))
	if _, ok := infoOf(t, noMvhd); ok {
		t.Fatal("no mvhd accepted")
	}
	zero := newMP4()
	zero.timescale = 0
	if _, ok := infoOf(t, sampleMP4(zero)); ok {
		t.Fatal("zero timescale accepted")
	}
	if _, ok := infoOf(t, cat(mp4box("free", make([]byte, 8)), sampleMP4(newMP4()))); ok {
		t.Fatal("ftyp not first accepted")
	}

	padded := newMP4()
	padded.moovPad = 8*1024*1024 + 10
	if _, ok := infoOf(t, sampleMP4(padded)); ok {
		t.Fatal("moov over 8 MB accepted")
	}

	lying := sampleMP4(newMP4())
	binary.BigEndian.PutUint32(lying[len(ftyp("isom")):], uint32(len(lying)*2))
	if _, ok := infoOf(t, lying); ok {
		t.Fatal("a box that overruns the file accepted")
	}

	tiny := sampleMP4(newMP4())
	binary.BigEndian.PutUint32(tiny[len(ftyp("isom")):], 4)
	if _, ok := infoOf(t, tiny); ok {
		t.Fatal("a box smaller than its header accepted")
	}
}

func TestMP4InfoGivesUpAfter10kBoxes(t *testing.T) {
	parts := [][]byte{ftyp("isom")}
	for i := 0; i < 10050; i++ {
		parts = append(parts, mp4box("free"))
	}
	parts = append(parts, mp4box("moov", mvhd(0, 1000, 5000)))
	if _, ok := infoOf(t, cat(parts...)); ok {
		t.Fatal("10k boxes accepted")
	}
}
