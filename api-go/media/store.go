package media

import (
	"errors"
	"io"
	"io/fs"
	"log"
	"math"
	"os"
	"path/filepath"
	"strings"
	"time"

	"app/core"

	"go.laravel.com/web"
)

// Logger is the store's console: media.js's log.error and log.warn.
type Logger interface {
	Errorf(format string, args ...any)
	Warnf(format string, args ...any)
}

type stdLogger struct{}

func (stdLogger) Errorf(format string, args ...any) { log.Printf(format, args...) }
func (stdLogger) Warnf(format string, args ...any)  { log.Printf(format, args...) }

// Options are createMediaStore's arguments. Dir is DATA_DIR/uploads. ReadState returns the
// profile's stored state, or nil when there is none or it does not parse — the store sweeps nobody
// it gets nil for. Now is injectable so the tests can walk the clock.
type Options struct {
	Dir       string
	Limits    *Limits // nil: MediaLimits(core.Env)
	ReadState func(uid string) core.Obj
	Now       func() float64 // ms; nil: core.NowMs
	IdleMs    int64          // an upload's stall timeout; 0: 60000
	Log       Logger
}

// Store is one instance's media store.
//
// Every method except Receive expects core.Mu to be held: call them from a route or from a
// core.Locked section. Receive streams a request body, so it must be called WITHOUT core.Mu (a
// route calls it inside core.Yield) and takes core.Locked around the shared state itself.
type Store struct {
	dir        string
	limits     Limits
	quotaBytes int64
	maxCap     int64
	idleMs     int64
	now        func() float64
	readState  func(uid string) core.Obj
	log        Logger
	users      map[string]*entryInfo // safe uid -> its folder, built once from one readdir
	orphans    map[string]bool       // folders already reported as belonging to no profile
}

// entryInfo is one profile's folder and what the store knows about it, kept current by every write.
type entryInfo struct {
	id       string
	dir      string
	bytes    int64
	count    int
	reserved int64
	inflight int
	hashes   map[string]fileInfo
}

type fileInfo struct {
	ext  string
	size int64
}

// NewStore builds a store (createMediaStore).
func NewStore(o Options) *Store {
	l := MediaLimits(nil)
	if o.Limits != nil {
		l = *o.Limits
	}
	s := &Store{
		dir:       o.Dir,
		limits:    l,
		now:       o.Now,
		readState: o.ReadState,
		idleMs:    o.IdleMs,
		log:       o.Log,
		users:     map[string]*entryInfo{},
		orphans:   map[string]bool{},
	}
	if s.now == nil {
		s.now = core.NowMs
	}
	if s.idleMs <= 0 {
		s.idleMs = 60000
	}
	if s.readState == nil {
		s.readState = func(string) core.Obj { return nil }
	}
	if s.log == nil {
		s.log = stdLogger{}
	}
	if l.QuotaMB > 0 {
		s.quotaBytes = int64(math.Round(l.QuotaMB * mb))
	}
	s.maxCap = s.capOf("image")
	if c := s.capOf("gif"); c > s.maxCap {
		s.maxCap = c
	}
	if c := s.capOf("video"); c > s.maxCap {
		s.maxCap = c
	}
	if c := s.capOf("audio"); c > s.maxCap {
		s.maxCap = c
	}
	return s
}

// Limits is the store's settings.
func (s *Store) Limits() Limits { return s.limits }

func (s *Store) capMB(kind string) float64 {
	switch kind {
	case "video":
		return s.limits.VideoMB
	case "gif":
		return s.limits.GifMB
	case "audio":
		return s.limits.AudioMB
	}
	return s.limits.ImageMB
}

func (s *Store) capOf(kind string) int64 { return int64(math.Round(s.capMB(kind) * mb)) }

func round1(n float64) float64 { return math.Round(n*10) / 10 }

// sanitise is the same sanitising as server.js stateFile(): only letters, digits, _ and - survive.
func sanitise(uid string) string {
	var b strings.Builder
	for _, r := range uid {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// safe is an id that may name a folder. An id that sanitises to nothing would name uploads/
// itself, and RemoveUser would then delete everybody's files.
func safe(uid string) string {
	s := sanitise(uid)
	if s == "" {
		panic("media: a profile id is required")
	}
	return s
}

func ensureDir(p string) {
	_ = os.MkdirAll(p, 0o700)
	// mkdir's mode is filtered by the umask and does nothing for a directory that already
	// existed; the Coach runtime's uid must not be able to list anyone's files.
	_ = os.Chmod(p, 0o700)
}

// entry is the profile's folder, built once per profile from one readdir and then kept current by
// every write and delete, so a state push never lists a directory.
func (s *Store) entry(uid string) *entryInfo {
	id := safe(uid)
	if e := s.users[id]; e != nil {
		return e
	}
	e := &entryInfo{id: id, dir: filepath.Join(s.dir, id), hashes: map[string]fileInfo{}}
	des, _ := os.ReadDir(e.dir)
	for _, d := range des {
		m := fileRe.FindStringSubmatch(d.Name())
		if m == nil || !d.Type().IsRegular() {
			continue
		}
		if _, ok := e.hashes[m[1]]; ok {
			continue
		}
		st, err := os.Stat(filepath.Join(e.dir, d.Name()))
		// An empty file is what a reset right after an upload can leave behind: not a file this
		// profile has. Left out, it is reported missing and the next upload replaces it.
		if err != nil || st.Size() == 0 {
			continue
		}
		e.hashes[m[1]] = fileInfo{ext: m[2], size: st.Size()}
		e.bytes += st.Size()
		e.count++
	}
	s.users[id] = e
	return e
}

// intact is the cache entry of hash when its file is whole: on disk, not empty, the size the cache
// knows and, given one, the size an upload of the same bytes has. nil otherwise.
func (s *Store) intact(e *entryInfo, hash string, size *int64) *fileInfo {
	f, ok := e.hashes[hash]
	if !ok {
		return nil
	}
	st, err := os.Stat(filepath.Join(e.dir, hash+"."+f.ext))
	if err != nil || st.Size() == 0 || st.Size() != f.size || (size != nil && *size != f.size) {
		return nil
	}
	return &f
}

func (s *Store) forget(e *entryInfo, hash string) {
	f, ok := e.hashes[hash]
	if !ok {
		return
	}
	delete(e.hashes, hash)
	e.bytes -= f.size
	e.count--
}

func (s *Store) usageOf(e *entryInfo) core.Obj {
	return core.Obj{"bytes": float64(e.bytes), "count": float64(e.count), "quotaBytes": float64(s.quotaBytes)}
}

/* ---------------------------------------------------------------- .gc.json */

func (s *Store) gcFile(e *entryInfo) string { return filepath.Join(e.dir, ".gc.json") }

// readMarks is when each stored hash was last seen leaving the state. Read fresh every time (it is
// a few hundred bytes), so what is on disk is the only truth. Unreadable = no marks: the grace
// starts over, which can only ever keep a file longer.
func (s *Store) readMarks(e *entryInfo) map[string]float64 {
	out := map[string]float64{}
	raw, err := os.ReadFile(s.gcFile(e))
	if err != nil {
		return out
	}
	var v any
	if core.Unmarshal(raw, &v) != nil {
		return out
	}
	o, ok := v.(core.Obj)
	if !ok {
		return out
	}
	for h, x := range o {
		n, ok := x.(float64)
		if HashRe.MatchString(h) && ok && !math.IsNaN(n) && !math.IsInf(n, 0) {
			out[h] = n
		}
	}
	return out
}

func (s *Store) writeMarks(e *entryInfo, marks map[string]float64) error {
	f := s.gcFile(e)
	tmp := f + ".tmp"
	body := core.Obj{}
	for h, t := range marks {
		body[h] = t
	}
	text, err := core.Marshal(body)
	if err != nil {
		return err
	}
	fh, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, werr := fh.Write(text)
	if werr == nil {
		werr = fh.Sync()
	}
	if cerr := fh.Close(); werr == nil {
		werr = cerr
	}
	if werr == nil {
		werr = os.Rename(tmp, f)
	}
	if werr != nil {
		_ = os.Remove(tmp)
		return werr
	}
	core.SyncDir(filepath.Dir(f))
	return nil
}

// reconcile brings the marks in line with refs: a referenced hash loses its mark, an unreferenced
// one without a mark gets t, marks for files that are gone are dropped. It reports whether
// anything changed.
func (s *Store) reconcile(e *entryInfo, refs map[string]bool, marks map[string]float64, t float64) bool {
	changed := false
	for h := range e.hashes {
		if refs[h] {
			if _, ok := marks[h]; ok {
				delete(marks, h)
				changed = true
			}
		} else if _, ok := marks[h]; !ok {
			marks[h] = t
			changed = true
		}
	}
	for h := range marks {
		if _, ok := e.hashes[h]; !ok {
			delete(marks, h)
			changed = true
		}
	}
	return changed
}

func (s *Store) stateOf(uid string) (S core.Obj) {
	defer func() {
		if recover() != nil {
			S = nil
		}
	}()
	S = s.readState(uid)
	if S == nil {
		return nil
	}
	return S
}

// NoteState is called after every state write: it marks a blob the state stopped referencing and
// clears the mark when it is back. It is the common path, so a profile that never uploaded costs
// one stat and nothing else.
func (s *Store) NoteState(uid string, state core.Obj) (bool, error) {
	id := safe(uid)
	// Nothing to do for a profile that never uploaded — and that is the common case.
	if _, ok := s.users[id]; !ok {
		if _, err := os.Stat(filepath.Join(s.dir, id)); err != nil {
			return false, nil
		}
	}
	e := s.entry(uid)
	if len(e.hashes) == 0 {
		return false, nil
	}
	marks := s.readMarks(e)
	changed := s.reconcile(e, ReferencedHashes(state), marks, s.now())
	if changed {
		if err := s.writeMarks(e, marks); err != nil {
			return changed, err
		}
	}
	return changed, nil
}

// SweepResult is one profile's sweep: how many blobs went and what they held.
type SweepResult struct {
	Removed    int
	FreedBytes int64
	Skipped    bool
}

// Sweep removes the profile's unreferenced blobs past the grace. graceMs nil is the configured
// grace (14 days; 0 for an explicit sweep); a profile whose state cannot be read is never swept.
func (s *Store) Sweep(uid string, graceMs *float64) SweepResult {
	g := s.limits.GcGraceDays * dayMs
	if graceMs != nil {
		g = *graceMs
	}
	return s.sweepLocked(uid, g)
}

func (s *Store) sweepLocked(uid string, graceMs float64) SweepResult {
	e := s.entry(uid)
	res := SweepResult{}
	if len(e.hashes) == 0 {
		return res
	}
	S := s.stateOf(uid)
	if S == nil {
		res.Skipped = true // never infer anything from a missing state
		return res
	}
	refs := ReferencedHashes(S)
	marks := s.readMarks(e)
	t := s.now()
	changed := s.reconcile(e, refs, marks, t)
	for h, f := range e.hashes {
		if refs[h] {
			continue
		}
		if graceMs > 0 {
			if mt, ok := marks[h]; !ok || t-mt < graceMs {
				continue
			}
		}
		if err := os.Remove(filepath.Join(e.dir, h+"."+f.ext)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			s.log.Errorf("media: could not delete %s %s %v", e.id, h, err)
			continue
		}
		s.forget(e, h)
		delete(marks, h)
		changed = true
		res.Removed++
		res.FreedBytes += f.size
	}
	if changed {
		if err := s.writeMarks(e, marks); err != nil {
			s.log.Errorf("media: could not write .gc.json for %s %v", e.id, err)
		}
	}
	return res
}

// cleanTmpOf removes the temp files of uploads that died with the process, or that a crash between
// write and rename left behind. olderThan 0 = all of them (boot, when nothing can be in flight).
func (s *Store) cleanTmpOf(userDir string, olderThan float64) int {
	t := s.now()
	tmpDir := filepath.Join(userDir, ".tmp")
	des, _ := os.ReadDir(tmpDir)
	n := 0
	for _, d := range des {
		p := filepath.Join(tmpDir, d.Name())
		if olderThan > 0 {
			st, err := os.Stat(p)
			if err != nil || t-float64(st.ModTime().UnixMilli()) < olderThan {
				continue
			}
		}
		if os.RemoveAll(p) == nil {
			n++
		}
	}
	g := filepath.Join(userDir, ".gc.json.tmp")
	if olderThan == 0 {
		_ = os.Remove(g)
	} else if st, err := os.Stat(g); err == nil && t-float64(st.ModTime().UnixMilli()) >= olderThan {
		_ = os.Remove(g)
	}
	return n
}

func (s *Store) userDirs() []string {
	des, err := os.ReadDir(s.dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, d := range des {
		if d.IsDir() && !strings.HasPrefix(d.Name(), ".") {
			out = append(out, d.Name())
		}
	}
	return out
}

func (s *Store) markIfUnreferenced(uid string, e *entryInfo, hash string) error {
	if S := s.stateOf(uid); S != nil && ReferencedHashes(S)[hash] {
		return nil
	}
	marks := s.readMarks(e)
	marks[hash] = s.now()
	return s.writeMarks(e, marks)
}

// touch is a device vouching for a file the server already has. If it was on its way out, the
// grace starts over: the state push that references it is usually a second behind.
func (s *Store) touch(e *entryInfo, hash string) {
	marks := s.readMarks(e)
	if _, ok := marks[hash]; !ok {
		return
	}
	marks[hash] = s.now()
	if err := s.writeMarks(e, marks); err != nil {
		s.log.Errorf("media: could not write .gc.json for %s %v", e.id, err)
	}
}

/* ---------------------------------------------------------------- the store */

// Discard is drain() for a refusal decided before Receive (no session, the hourly budget): it
// takes at most twice the largest cap off the wire so the answer arrives, and the server then
// closes the connection instead of reading an unbounded body to its end.
func (s *Store) Discard(r *web.Request) {
	if r == nil {
		return
	}
	if r.ContentLength > 2*s.maxCap {
		return // answered first, then the connection closes (see Receive)
	}
	core.Yield(func() { s.drain(core.IdleBody(r, r.Body, drainIdle), 2*s.maxCap) }) // a network wait: called holding Mu, other requests run meanwhile
}

// drainIdle ends a refusal's drain once the client stops sending: it is waiting for the answer
// (node answers first and drains behind it; a Go handler answers when it returns).
const drainIdle = 2 * time.Second

// drain reads and discards what is left of a refused upload, so the answer reaches the client
// instead of a connection reset. A client that keeps sending past limit is not a mistaken one: the
// rest stays unread and the server cuts the connection.
func (s *Store) drain(body io.Reader, limit int64) {
	if body == nil {
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(body, limit))
}

// Usage is {bytes, count, quotaBytes} of the profile's folder.
func (s *Store) Usage(uid string) core.Obj { return s.usageOf(s.entry(uid)) }

// Has reports whether the profile's folder holds that hash.
func (s *Store) Has(uid, hash string) bool {
	_, ok := s.entry(uid).hashes[hash]
	return ok
}

// File is a stored file, or nil. It checks the disk, so a file that vanished from under the cache
// is forgotten rather than answered with a 500.
type File struct {
	Path string
	Ext  string
	Mime string
	Size int64
}

// File is {path, ext, mime, size} of a stored file, or nil.
func (s *Store) File(uid, hash string) *File {
	e := s.entry(uid)
	f, ok := e.hashes[hash]
	if !ok {
		return nil
	}
	p := filepath.Join(e.dir, hash+"."+f.ext)
	st, err := os.Stat(p)
	if err != nil {
		s.forget(e, hash)
		return nil
	}
	if !st.Mode().IsRegular() {
		return nil
	}
	if st.Size() == 0 {
		s.forget(e, hash) // not whole: missing, for a device to send again
		return nil
	}
	if st.Size() != f.size {
		e.bytes += st.Size() - f.size
		f.size = st.Size()
		e.hashes[hash] = f
	}
	return &File{Path: p, Ext: f.ext, Mime: extMime[f.ext], Size: st.Size()}
}

// Missing answers which of these hashes the profile's folder does not have, so a device uploads
// only those. A file that is not whole counts as missing: the device that has it sends it again.
func (s *Store) Missing(uid string, hashes []string) core.Obj {
	e := s.entry(uid)
	seen := map[string]bool{}
	missing := core.Arr{}
	for _, h := range hashes {
		if seen[h] {
			continue
		}
		seen[h] = true
		if s.intact(e, h, nil) == nil {
			missing = append(missing, h)
		}
	}
	return core.Obj{"missing": missing, "usage": s.usageOf(e)}
}

// SweepAllResult is one hourly pass over every folder.
type SweepAllResult struct {
	Swept      int
	Removed    int
	FreedBytes int64
	Skipped    int
	Orphans    int
	Tmp        int
}

// SweepAll is the hourly pass. Only profiles in uids are swept, and only when their state reads; a
// folder that belongs to nobody in db.json is left alone and said so, once per process — only an
// admin deleting the profile removes a folder.
func (s *Store) SweepAll(uids []string, graceMs *float64) SweepAllResult {
	known := map[string]string{}
	for _, u := range uids {
		if id := sanitise(u); id != "" {
			known[id] = u
		}
	}
	var out SweepAllResult
	for _, name := range s.userDirs() {
		out.Tmp += s.cleanTmpOf(filepath.Join(s.dir, name), hourMs)
		uid, ok := known[name]
		if !ok {
			out.Orphans++
			if !s.orphans[name] {
				s.orphans[name] = true
				s.log.Warnf("media: uploads/%s belongs to no profile in db.json — left alone", name)
			}
			continue
		}
		g := s.limits.GcGraceDays * dayMs
		if graceMs != nil {
			g = *graceMs
		}
		r := s.sweepLocked(uid, g)
		if r.Skipped {
			out.Skipped++
		} else {
			out.Swept++
		}
		out.Removed += r.Removed
		out.FreedBytes += r.FreedBytes
	}
	return out
}

// Adopted is what Adopt did: a file already there, or the size it copied in.
type Adopted struct {
	Existed bool
	Size    int64
}

// Adopt is a file copied in from the shared library (an import): into the profile's own folder,
// against its quota, marked like a fresh upload until the state that names it arrives. A hash the
// profile already has is left as it is.
func (s *Store) Adopt(uid, hash, src, ext string) (Adopted, error) {
	if !HashRe.MatchString(hash) || extMime[ext] == "" {
		return Adopted{}, NewError(400, "bad-request", nil, nil)
	}
	e := s.entry(uid)
	if s.intact(e, hash, nil) != nil {
		s.touch(e, hash)
		return Adopted{Existed: true}, nil
	}
	st, err := os.Stat(src)
	if err != nil {
		return Adopted{}, err
	}
	size := st.Size()
	if s.quotaBytes > 0 && e.bytes+e.reserved+size > s.quotaBytes {
		return Adopted{}, NewError(413, "media-quota", core.Obj{"usage": s.usageOf(e)}, nil)
	}
	ensureDir(e.dir)
	dst := filepath.Join(e.dir, hash+"."+ext)
	tmp := dst + ".adopt"
	_ = os.Remove(tmp)
	if err := os.Link(src, tmp); err != nil {
		if err := copyFile(src, tmp); err != nil {
			_ = os.Remove(tmp)
			return Adopted{}, err
		}
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Remove(tmp)
		return Adopted{}, err
	}
	core.SyncDir(e.dir)
	s.forget(e, hash)
	e.hashes[hash] = fileInfo{ext: ext, size: size}
	e.bytes += size
	e.count++
	if err := s.markIfUnreferenced(uid, e, hash); err != nil {
		s.log.Errorf("media: could not mark %s %s %v", e.id, hash, err)
	}
	return Adopted{Size: size}, nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err = io.Copy(out, in); err == nil {
		err = out.Sync()
	}
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	return err
}

// DropFile takes one file out of a profile's folder: only the library's admin removal asks, and
// only for a file its import copied there.
func (s *Store) DropFile(uid, hash string) (bool, error) {
	e := s.entry(uid)
	f, ok := e.hashes[hash]
	if !ok {
		return false, nil
	}
	if err := os.Remove(filepath.Join(e.dir, hash+"."+f.ext)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return false, err
	}
	s.forget(e, hash)
	return true, nil
}

// RemoveUser is the admin delete: the profile's whole folder.
func (s *Store) RemoveUser(uid string) {
	id := safe(uid)
	delete(s.users, id)
	_ = os.RemoveAll(filepath.Join(s.dir, id))
}

// CleanTmp is boot: nothing is in flight yet, so every temp file is a leftover.
func (s *Store) CleanTmp() int {
	n := 0
	for _, name := range s.userDirs() {
		n += s.cleanTmpOf(filepath.Join(s.dir, name), 0)
	}
	return n
}
