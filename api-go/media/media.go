/*
	Photos, GIFs and videos of a person's own exercises: the server half.

A custom exercise in the state carries a MediaRef (sha256, kind, mime, size, dimensions, a poster
ref) and never the bytes. The bytes live here, per profile and named by their hash:

	DATA_DIR/uploads/<uid>/<sha256>.<ext>     0700 directories, 0600 files
	DATA_DIR/uploads/<uid>/.gc.json           { hash: unreferencedSinceMs }
	DATA_DIR/uploads/<uid>/.tmp/<random>      uploads in flight; never outlive their request

What this module promises, and why each promise is shaped the way it is:

  - It never decodes media. The only bytes it interprets are the first 64 (magic numbers) and, for
    MP4/MOV, the box headers down to mvhd. No image library means no decompression bomb, no codec
    parser and no dependency; the metadata scrub and re-encode happen on the device that picked it.
  - It never buffers an upload. A video may be 40 MB, so bytes go from the socket through a hash to
    a temp file and nowhere else.
  - It never deletes because something is missing. A state file that cannot be read, a user that is
    not in db.json and an unreadable .gc.json all mean "keep everything". Blobs only go when the
    profile's own readable state has not referenced them for the whole grace period, or when the
    profile itself is deleted. Devices that still hold a blob the server dropped upload it again.
  - The directory is the access check. Nothing here takes a uid from a request; every lookup is in
    the caller's own folder, so there is no way to learn whether someone else has a file.

Concurrency: every exported Store method except Receive expects core.Mu to be held (they are
called from routes and from the hourly pass, exactly where the JS runs on the event loop).
Receive streams a body, so it releases the event loop and takes core.Locked around the shared
state itself: call it WITHOUT core.Mu, inside core.Yield.
*/
package media

import (
	"log"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"app/core"
)

// HashRe is the name of a stored blob: a lowercase sha256 in hex.
var HashRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

const (
	mb     = 1024 * 1024 // every *_MB setting means MiB; the client uses the same unit
	hourMs = 3600000.0
	dayMs  = 24 * hourMs
	// HeadBytes is enough for every magic number below, the WebM DocType included.
	HeadBytes = 64
	// MaxInflight is the concurrent uploads one profile may have.
	MaxInflight = 2
)

var fileRe = regexp.MustCompile(`^([0-9a-f]{64})\.(jpg|png|webp|gif|mp4|mov|webm|wav)$`)

// MediaType is one of the eight types that are ever stored. Category is what the client may not
// lie about: a JPEG declared as a GIF is still a still image and is stored as the JPEG it is, but
// a video declared as an image would slip past the image cap, so that mismatch is refused.
type MediaType struct {
	Mime     string
	Kind     string
	Category string
	Ext      string
}

// MediaTypes are the eight types the server stores, by mime.
var MediaTypes = map[string]MediaType{
	"image/jpeg":      {"image/jpeg", "image", "still", "jpg"},
	"image/png":       {"image/png", "image", "still", "png"},
	"image/webp":      {"image/webp", "image", "still", "webp"},
	"image/gif":       {"image/gif", "gif", "still", "gif"},
	"video/mp4":       {"video/mp4", "video", "video", "mp4"},
	"video/quicktime": {"video/quicktime", "video", "video", "mov"},
	"video/webm":      {"video/webm", "video", "video", "webm"},
	// A sound of the user's own for the rest timer (v1.4.5): always the 16-bit PCM WAV the app
	// wrote from what was picked, at most 30 s.
	"audio/wav": {"audio/wav", "audio", "audio", "wav"},
}

// extMime is the mime of a stored file, by its extension.
var extMime = func() map[string]string {
	m := make(map[string]string, len(MediaTypes))
	for mime, t := range MediaTypes {
		m[t.Ext] = mime
	}
	return m
}()

/* ---------------------------------------------------------------- limits */

var offRe = regexp.MustCompile(`(?i)^(0|false|no|off)$`)

// Limits are the instance's media settings, read from the environment (docs/SELF_HOSTING.md).
// Every MB value is MiB and may be fractional. A value that does not parse falls back to its
// default rather than to 0: a typo must not turn the quota off or refuse every upload.
type Limits struct {
	Enabled        bool
	QuotaMB        float64 // 0 = no cap
	ImageMB        float64
	GifMB          float64
	VideoMB        float64 // v1.4.5: 40 before; the app shrinks big videos first
	VideoSec       float64
	AudioMB        float64 // a sound of one's own: 30 s of WAV is 1.3 MB
	GcGraceDays    float64
	UploadsPerHour int
	MinFreeMB      float64 // 0 = no floor
}

// MediaLimits reads the instance's media settings. env is core.Env in production.
func MediaLimits(env func(string) string) Limits {
	if env == nil {
		env = core.Env
	}
	num := func(key string, def, min float64) float64 {
		raw := strings.TrimSpace(env(key))
		if raw == "" {
			return def
		}
		n, err := strconv.ParseFloat(raw, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) || n < min {
			return def
		}
		return n
	}
	return Limits{
		Enabled:        !offRe.MatchString(strings.TrimSpace(env("MEDIA_UPLOADS"))),
		QuotaMB:        num("MEDIA_QUOTA_MB", 200, 0),
		ImageMB:        num("MEDIA_IMAGE_MAX_MB", 2, 0.001),
		GifMB:          num("MEDIA_GIF_MAX_MB", 8, 0.001),
		VideoMB:        num("MEDIA_VIDEO_MAX_MB", 100, 0.001),
		VideoSec:       num("MEDIA_VIDEO_MAX_SEC", 60, 1),
		AudioMB:        num("MEDIA_AUDIO_MAX_MB", 2, 0.001),
		GcGraceDays:    num("MEDIA_GC_GRACE_DAYS", 14, 0),
		UploadsPerHour: int(math.Floor(num("MEDIA_UPLOADS_PER_HOUR", 600, 1))),
		MinFreeMB:      num("MEDIA_MIN_FREE_MB", 512, 0),
	}
}

// MediaConfig is the block GET /api/config hands out. Public: the caps are not a secret, and the
// editor needs them before the first upload to refuse a file the server would refuse anyway.
//
// `workouts`, `days`, `sets`, `sounds`, `avatar` and `builtin` say this server keeps the files of a
// workout's media, of a photo filed under a day, of a set's form video, of a sound of one's own, of
// the profile picture and of your own media on a built-in exercise. An older server said nothing
// and would sweep those, so the app keeps such files on the device that has them.
func MediaConfig(l Limits) core.Obj {
	return core.Obj{
		"imageMB": l.ImageMB, "gifMB": l.GifMB, "videoMB": l.VideoMB, "videoSec": l.VideoSec,
		"audioMB": l.AudioMB, "quotaMB": l.QuotaMB,
		"workouts": true, "days": true, "sets": true, "sounds": true, "avatar": true, "builtin": true,
	}
}

/* ---------------------------------------------------------------- errors */

var messages = map[string]string{
	"bad-request":     "bad request",
	"media-type":      "that file type is not accepted",
	"media-too-large": "that file is too large",
	"media-quota":     "your space for photos and videos is full",
	"media-invalid":   "that video could not be read",
	"media-too-long":  "that video is too long",
	"media-missing":   "no such file",
	"hash-mismatch":   "the file does not match its name",
	"storage-full":    "the server is running out of disk space",
	"busy":            "too many uploads at once, try again in a moment",
	"locked":          "too many uploads, try again later",
	"timeout":         "the upload stalled",
}

// NewError is a media refusal the client caused or can act on: the route answers it as
// {error, code, ...extra} with its status and headers (core.Fail does), and it is not logged: a
// refused file is not a server error.
func NewError(status int, code string, extra core.Obj, headers map[string]string) *core.APIError {
	msg, ok := messages[code]
	if !ok {
		msg = code
	}
	body := core.Obj{"error": msg, "code": code}
	for k, v := range extra {
		body[k] = v
	}
	return &core.APIError{Status: status, Body: body, Headers: headers}
}

// ErrClientGone is a client that hung up mid-upload: server.js answers nothing at all, so the
// route returns nil for it instead of core.Fail(err). Test with errors.Is.
var ErrClientGone = core.ErrClientGone

type clientGone struct{ err error }

func (e *clientGone) Error() string        { return "client went away mid-upload: " + e.err.Error() }
func (e *clientGone) Unwrap() error        { return e.err }
func (e *clientGone) Is(target error) bool { return target == ErrClientGone }

/* ---------------------------------------------------------------- the instance's store */

var (
	instance *Store
	on       bool
)

// Default is the instance's media store, created at start (nil before core.Register has run). It
// exists even with MEDIA_UPLOADS=0: an admin deleting a profile must still remove files uploaded
// while it was on.
func Default() *Store { return instance }

// Enabled is MEDIA_UPLOADS not saying no: it gates the routes and the /api/config block.
func Enabled() bool { return on }

func init() {
	core.OnStart(func() error {
		l := MediaLimits(nil)
		on = l.Enabled
		instance = NewStore(Options{Dir: core.Path("uploads"), Limits: &l, ReadState: core.ReadState})
		// Leftovers of uploads the previous process was receiving when it stopped.
		instance.CleanTmp()
		// The grace clock of every state push, the way server.js calls noteState after a write.
		core.StateWriteHooks = append(core.StateWriteHooks, func(uid string, cur, next, active core.Obj) error {
			if !on {
				return nil
			}
			if _, err := instance.NoteState(uid, next); err != nil {
				log.Printf("media noteState %v", err)
			}
			return nil
		})
		if on {
			// The hourly pass of every profile in db.json, plus one a few minutes after boot so an
			// instance redeployed more often than hourly still gets one.
			go func() {
				time.Sleep(5 * time.Minute)
				sweepAll()
				t := time.NewTicker(time.Hour)
				defer t.Stop()
				for range t.C {
					sweepAll()
				}
			}()
		}
		return nil
	})
}

func sweepAll() {
	core.Locked(func() {
		if instance == nil {
			return
		}
		var uids []string
		for _, u := range core.Users() {
			uids = append(uids, core.Str(u, "id"))
		}
		r := instance.SweepAll(uids, nil)
		if r.Removed > 0 || r.Tmp > 0 {
			log.Printf("media: swept %d unreferenced file(s), %.1f MB, %d stale upload(s)",
				r.Removed, float64(r.FreedBytes)/mb, r.Tmp)
		}
	})
}
