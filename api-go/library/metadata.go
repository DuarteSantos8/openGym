// Before a file is shared: does its container still carry anything that can say who, where or
// when (library design 6.5)? Only headers are read, nothing is decoded. The app already strips
// all of it on the device (canvas re-encode, cleanGif, scrubMp4, sound-ingest); this is the second
// look, because a shared file is seen by everybody on the server. A refusal is 422 media-metadata
// and the app encodes the file again.
//
//	JPEG  no APP1 (Exif, XMP), APP13 (IPTC) or COM segment; APP2 only as an ICC profile
//	PNG   no eXIf, tEXt, iTXt or zTXt chunk
//	WebP  no EXIF or "XMP " chunk
//	GIF   no comment extension, no application extension but the looping one
//	MP4   no udta, meta or uuid box left anywhere the scrub looks (it renames them to free)
//	WAV   RIFF/WAVE with fmt and data only, at most the sound length the server allows
//	WebM  refused outright: the device does not scrub it yet
package library

import (
	"encoding/binary"
	"math"
	"os"

	"app/core"
)

func meta(what string) *LibraryError {
	return &LibraryError{Status: 422, Code: "media-metadata", Message: "that file still carries " + what + "; the app cleans it before sharing"}
}

// latin1 is the JS's b.toString('latin1', off, off+len), empty when the bytes are not there.
func latin1(b []byte, off, n int) string {
	if off < 0 || len(b) < off+n {
		return ""
	}
	out := make([]byte, n)
	for i := 0; i < n; i++ {
		out[i] = b[off+i]
	}
	return string(out)
}

// JPEGClean is jpegClean(b).
func JPEGClean(b []byte) bool {
	i := 2
	for i+4 <= len(b) {
		if b[i] != 0xff {
			return true
		}
		mk := b[i+1]
		if mk == 0xd8 || (mk >= 0xd0 && mk <= 0xd7) || mk == 0x01 {
			i += 2
			continue
		}
		if mk == 0xda || mk == 0xd9 {
			return true
		}
		if mk == 0xe1 || mk == 0xed || mk == 0xfe {
			return false
		}
		if mk == 0xe2 && latin1(b, i+4, 11) != "ICC_PROFILE" {
			return false
		}
		i += 2 + int(binary.BigEndian.Uint16(b[i+2:]))
	}
	return true
}

// PNGClean is pngClean(b).
func PNGClean(b []byte) bool {
	i := 8
	for i+8 <= len(b) {
		n := int(binary.BigEndian.Uint32(b[i:]))
		id := latin1(b, i+4, 4)
		if id == "eXIf" || id == "tEXt" || id == "iTXt" || id == "zTXt" {
			return false
		}
		if id == "IEND" {
			return true
		}
		i += 12 + n
	}
	return true
}

// WebPClean is webpClean(b).
func WebPClean(b []byte) bool {
	i := 12
	for i+8 <= len(b) {
		id := latin1(b, i, 4)
		if id == "EXIF" || id == "XMP " {
			return false
		}
		n := int(binary.LittleEndian.Uint32(b[i+4:]))
		i += 8 + n + (n & 1)
	}
	return true
}

// GIFClean is gifClean(b): it walks the block structure, header, logical screen, colour tables,
// then images and extensions.
func GIFClean(b []byte) bool {
	if len(b) < 13 {
		return false
	}
	i := 13
	flags := b[10]
	if flags&0x80 != 0 {
		i += 3 * (2 << (flags & 7))
	}
	subBlocks := func() {
		for i < len(b) {
			n := int(b[i])
			i++
			if n == 0 {
				return
			}
			i += n
		}
	}
	for i < len(b) {
		tag := b[i]
		i++
		if tag == 0x3b {
			return true
		}
		if tag == 0x21 {
			label := b[i]
			i++
			if label == 0xfe { // comment
				return false
			}
			if label == 0xff { // application: only NETSCAPE/ANIMEXTS looping
				id := latin1(b, i+1, 11)
				if id != "NETSCAPE2.0" && id != "ANIMEXTS1.0" {
					return false
				}
			}
			subBlocks()
		} else if tag == 0x2c {
			if i+9 > len(b) {
				return false
			}
			lf := b[i+8]
			i += 9
			if lf&0x80 != 0 {
				i += 3 * (2 << (lf & 7))
			}
			i++ // LZW minimum code size
			subBlocks()
		} else {
			return false
		}
	}
	return true
}

// WAVInfo is wavInfo(b): { ok, sec } for a WAV with only fmt and data chunks, plain PCM, its
// length from the header. A chunk too short to read is not ok, where the JS would throw.
func WAVInfo(b []byte) (sec float64, ok bool) {
	if latin1(b, 0, 4) != "RIFF" || latin1(b, 8, 4) != "WAVE" {
		return 0, false
	}
	i, byteRate, dataLen := 12, uint32(0), -1
	for i+8 <= len(b) {
		id := latin1(b, i, 4)
		n := binary.LittleEndian.Uint32(b[i+4:])
		switch id {
		case "fmt ":
			if i+20 > len(b) || binary.LittleEndian.Uint16(b[i+8:]) != 1 {
				return 0, false
			}
			byteRate = binary.LittleEndian.Uint32(b[i+16:])
		case "data":
			dataLen = int(min(n, uint32(len(b)-i-8)))
		default:
			return 0, false
		}
		i += 8 + int(n) + int(n&1)
	}
	if byteRate == 0 || dataLen < 0 {
		return 0, false
	}
	return float64(dataLen) / float64(byteRate), true
}

var (
	mp4Containers = map[string]bool{"moov": true, "trak": true, "mdia": true, "minf": true, "stbl": true, "edts": true, "dinf": true, "mvex": true, "moof": true, "traf": true}
	mp4Metadata   = map[string]bool{"udta": true, "meta": true, "uuid": true}
)

// MP4Clean is mp4Clean(fd, size): positioned reads over the box headers, so a 25 MB video is
// never loaded whole.
func MP4Clean(f *os.File, size int64) bool {
	boxes := 0
	head := make([]byte, 16)
	var walk func(pos, end int64, depth int) bool
	walk = func(pos, end int64, depth int) bool {
		for pos+8 <= end {
			boxes++
			if boxes > 20000 || depth > 12 {
				return false
			}
			n, _ := f.ReadAt(head, pos)
			if n < 8 {
				return false
			}
			length := int64(binary.BigEndian.Uint32(head))
			hl := int64(8)
			if length == 1 {
				if n < 16 {
					return false
				}
				wide := binary.BigEndian.Uint64(head[8:])
				if wide > math.MaxInt64 {
					return false
				}
				length = int64(wide)
				hl = 16
			} else if length == 0 {
				length = end - pos
			}
			if length < hl || pos+length > end {
				return false
			}
			boxType := string(head[4:8])
			if mp4Metadata[boxType] {
				return false
			}
			if mp4Containers[boxType] && !walk(pos+hl, pos+length, depth+1) {
				return false
			}
			pos += length
		}
		return true
	}
	return walk(0, size, 0)
}

// CheckShareable is checkShareable: a LibraryError when the stored file at `file` (sniffed as
// `mime`) may not be shared as is. soundSec is cfg.SoundSec.
func CheckShareable(file, mime string, size int64, soundSec float64) error {
	if mime == "video/webm" {
		return &LibraryError{Status: 422, Code: "media-webm", Message: "please share this video as an MP4"}
	}
	if mime == "video/mp4" || mime == "video/quicktime" {
		f, err := os.Open(file)
		if err != nil {
			return err
		}
		defer f.Close()
		if !MP4Clean(f, size) {
			return meta("a metadata box")
		}
		return nil
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	switch mime {
	case "image/jpeg":
		if !JPEGClean(b) {
			return meta("Exif or XMP")
		}
	case "image/png":
		if !PNGClean(b) {
			return meta("text or Exif chunks")
		}
	case "image/webp":
		if !WebPClean(b) {
			return meta("Exif or XMP")
		}
	case "image/gif":
		if !GIFClean(b) {
			return meta("a comment")
		}
	case "audio/wav":
		sec, ok := WAVInfo(b)
		if !ok {
			return meta("extra chunks such as a title or an artist")
		}
		if sec > soundSec+0.5 {
			return &LibraryError{Status: 413, Code: "media-too-long", Message: "that sound is too long to share", Extra: core.Obj{"maxSec": soundSec}}
		}
	}
	return nil
}
