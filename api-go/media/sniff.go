package media

import (
	"encoding/binary"
	"math"
	"os"
)

// mp4Brands are the ISO-BMFF brands that mean a video.
var mp4Brands = map[string]bool{
	"isom": true, "iso2": true, "iso3": true, "iso4": true, "iso5": true, "iso6": true,
	"mp41": true, "mp42": true, "avc1": true, "M4V ": true, "M4VP": true,
	"dash": true, "mmp4": true, "MSNV": true, "3gp4": true, "3gp5": true, "3gp6": true, "3g2a": true,
}

// vint is an EBML variable-length integer at b[i]. IDs keep their length marker, sizes drop it.
func vint(b []byte, i int, keepMarker bool) (value int, length int, ok bool) {
	if i >= len(b) || b[i] == 0 {
		return 0, 0, false
	}
	first := b[i]
	length = 1
	for first&(0x80>>(length-1)) == 0 {
		length++
		if length > 8 {
			return 0, 0, false
		}
	}
	if i+length > len(b) {
		return 0, 0, false
	}
	v := int(first)
	if !keepMarker {
		v = int(first & (0xff >> length))
	}
	for k := 1; k < length; k++ {
		v = v*256 + int(b[i+k])
	}
	return v, length, true
}

// ebmlDocType is the DocType of an EBML header ('webm', 'matroska'), read off the header's children.
func ebmlDocType(b []byte) (string, bool) {
	hs, hlen, ok := vint(b, 4, false)
	if !ok {
		return "", false
	}
	i := 4 + hlen
	end := i + hs
	if end > len(b) {
		end = len(b)
	}
	for i < end {
		id, idLen, ok := vint(b, i, true)
		if !ok {
			return "", false
		}
		sz, szLen, ok := vint(b, i+idLen, false)
		if !ok {
			return "", false
		}
		body := i + idLen + szLen
		if id == 0x4282 {
			if body+sz > len(b) {
				return "", false
			}
			s := string(b[body : body+sz])
			for len(s) > 0 && s[len(s)-1] == 0 {
				s = s[:len(s)-1]
			}
			return s, true
		}
		i = body + sz
	}
	return "", false
}

// SniffMedia is what a file is, from its first bytes alone — never from its name or a declared
// type. The client's own sniff follows the same rules and additionally reads HEIC/AVIF, which it
// only ever re-encodes; the server refuses them.
func SniffMedia(head []byte) (MediaType, bool) {
	b := head
	as := func(mime string) (MediaType, bool) { return MediaTypes[mime], true }
	at := func(off int, want ...byte) bool {
		if off+len(want) > len(b) {
			return false
		}
		for i, x := range want {
			if b[off+i] != x {
				return false
			}
		}
		return true
	}
	ascii := func(off, n int) string {
		if len(b) < off+n {
			return ""
		}
		return string(b[off : off+n])
	}
	switch {
	case at(0, 0xff, 0xd8, 0xff):
		return as("image/jpeg")
	case at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a):
		return as("image/png")
	case ascii(0, 6) == "GIF87a" || ascii(0, 6) == "GIF89a":
		return as("image/gif")
	case ascii(0, 4) == "RIFF" && ascii(8, 4) == "WEBP":
		return as("image/webp")
	case ascii(0, 4) == "RIFF" && ascii(8, 4) == "WAVE":
		// A WAV of plain PCM ("fmt " right after the header, format 1): the only sound stored.
		if ascii(12, 4) == "fmt " && len(b) >= 22 && binary.LittleEndian.Uint16(b[20:22]) == 1 {
			return as("audio/wav")
		}
		return MediaType{}, false
	case ascii(4, 4) == "ftyp":
		brand := ascii(8, 4)
		if brand == "qt  " {
			return as("video/quicktime")
		}
		if mp4Brands[brand] {
			return as("video/mp4")
		}
		return MediaType{}, false // HEIC/AVIF stills, M4A audio and every brand nobody vouched for
	case at(0, 0x1a, 0x45, 0xdf, 0xa3):
		if docType, ok := ebmlDocType(b); ok && docType == "webm" {
			return as("video/webm")
		}
		return MediaType{}, false
	}
	return MediaType{}, false
}

/* ---------------------------------------------------------------- MP4 / MOV */

const (
	moovMax  = 8 * mb // a real moov for a 60 s clip is well under 1 MB
	maxBoxes = 10000
	// maxSafe is Number.MAX_SAFE_INTEGER: nothing in a real file comes near 2^53.
	maxSafe = int64(1)<<53 - 1
)

// MP4 is what an MP4/MOV's headers say: its brand, and its length when the file states one.
type MP4 struct {
	Brand       string
	DurationSec *float64
}

type box struct {
	typ     string
	body    int64
	bodyLen int64
	end     int64
}

func readAt(f *os.File, pos, n int64) ([]byte, bool) {
	buf := make([]byte, n)
	if _, err := f.ReadAt(buf, pos); err != nil {
		return nil, false
	}
	return buf, true
}

// boxAt is the box whose header starts at pos, which must end by end. size 1 = a 64-bit size
// follows, size 0 = the box runs to end. Anything that would reach outside its parent is a broken
// file.
func boxAt(f *os.File, pos, end int64) (box, bool) {
	if end-pos < 8 {
		return box{}, false
	}
	n := end - pos
	if n > 16 {
		n = 16
	}
	h, ok := readAt(f, pos, n)
	if !ok {
		return box{}, false
	}
	size := int64(binary.BigEndian.Uint32(h[0:4]))
	headerLen := int64(8)
	if size == 1 {
		if len(h) < 16 {
			return box{}, false
		}
		size = u64(h[8:16])
		if size == maxSafe {
			return box{}, false
		}
		headerLen = 16
	} else if size == 0 {
		size = end - pos
	}
	if size < headerLen || pos+size > end {
		return box{}, false
	}
	return box{typ: string(h[4:8]), body: pos + headerLen, bodyLen: size - headerLen, end: pos + size}, true
}

// u64 is a 64-bit field as a number, clamped: all ones (the "unknown" marker) has to stay
// recognisable after the conversion.
func u64(buf []byte) int64 {
	v := binary.BigEndian.Uint64(buf)
	if v > uint64(maxSafe) {
		return maxSafe
	}
	return int64(v)
}

// unknownDur is a duration field that says "unknown": zero (fragmented files) or all ones.
func unknownDur(d int64, version int) bool {
	if d == 0 {
		return true
	}
	if version == 1 {
		return d == maxSafe
	}
	return d == 0xffffffff
}

// MP4Info is the brand and length of an MP4/MOV, read from box headers with positioned reads — the
// moov may sit at the very end (a file written without "fast start"), and the file is never
// loaded. ok is false for anything that is not a well-formed file: no ftyp first, no moov, no
// mvhd, a zero timescale, a box that overruns its parent, more than 10k boxes, or a moov over 8 MB.
func MP4Info(f *os.File, size int64) (MP4, bool) {
	pos, count, found := int64(0), 0, false
	brand := ""
	var moov box
	for pos < size {
		count++
		if count > maxBoxes {
			return MP4{}, false
		}
		b, ok := boxAt(f, pos, size)
		if !ok {
			return MP4{}, false
		}
		if count == 1 {
			if b.typ != "ftyp" || b.bodyLen < 4 {
				return MP4{}, false
			}
			bb, ok := readAt(f, b.body, 4)
			if !ok {
				return MP4{}, false
			}
			brand = string(bb)
		}
		if b.typ == "moov" {
			moov, found = b, true
			break
		}
		pos = b.end
	}
	if !found || moov.bodyLen+8 > moovMax {
		return MP4{}, false
	}
	var (
		timescale      int64
		dur, fragDur   float64
		hasDur, hasFrg bool
		sawMvhd        bool
	)
	pos = moov.body
	for pos < moov.end {
		count++
		if count > maxBoxes {
			return MP4{}, false
		}
		b, ok := boxAt(f, pos, moov.end)
		if !ok {
			return MP4{}, false
		}
		if b.typ == "mvhd" && !sawMvhd {
			sawMvhd = true
			n := b.bodyLen
			if n > 32 {
				n = 32
			}
			v, ok := readAt(f, b.body, n)
			if !ok || len(v) < 20 {
				return MP4{}, false
			}
			if v[0] == 1 {
				if len(v) < 32 {
					return MP4{}, false
				}
				timescale = int64(binary.BigEndian.Uint32(v[20:24]))
				d := u64(v[24:32])
				if !unknownDur(d, 1) {
					dur, hasDur = float64(d), true
				}
			} else {
				timescale = int64(binary.BigEndian.Uint32(v[12:16]))
				d := int64(binary.BigEndian.Uint32(v[16:20]))
				if !unknownDur(d, 0) {
					dur, hasDur = float64(d), true
				}
			}
		} else if b.typ == "mvex" {
			// A fragmented file (Safari's MediaRecorder, some editors) leaves mvhd at 0 and states
			// the whole length here, in mehd, in the same timescale.
			p := b.body
			for p < b.end {
				count++
				if count > maxBoxes {
					return MP4{}, false
				}
				c, ok := boxAt(f, p, b.end)
				if !ok {
					return MP4{}, false
				}
				if c.typ == "mehd" {
					n := c.bodyLen
					if n > 12 {
						n = 12
					}
					if v, ok := readAt(f, c.body, n); ok && len(v) >= 8 {
						wide := v[0] == 1 && len(v) >= 12
						var d int64
						version := 0
						if wide {
							d, version = u64(v[4:12]), 1
						} else {
							d = int64(binary.BigEndian.Uint32(v[4:8]))
						}
						if !unknownDur(d, version) {
							fragDur, hasFrg = float64(d), true
						}
					}
				}
				p = c.end
			}
		}
		pos = b.end
	}
	if !sawMvhd || timescale == 0 {
		return MP4{}, false
	}
	out := MP4{Brand: brand}
	if hasDur || hasFrg {
		ticks := dur
		if !hasDur {
			ticks = fragDur
		}
		secs := math.Round(ticks/float64(timescale)*1000) / 1000
		out.DurationSec = &secs
	}
	return out, true
}

// mp4File is MP4Info for a file on disk.
func mp4File(file string, size int64) (MP4, bool) {
	f, err := os.Open(file)
	if err != nil {
		return MP4{}, false
	}
	defer f.Close()
	return MP4Info(f, size)
}
