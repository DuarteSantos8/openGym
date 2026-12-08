// Package password hashes passwords and checks their policy (#118), the port of api/password.js.
//
// A hash is stored as one self-describing string, PHC style:
//
//	$scrypt$v=1$ln=15,r=8,p=1$<salt, base64>$<key, base64>
//
// The parameters travel with every hash, so they can be raised later without a migration:
// VerifyPassword reads whatever a hash says, and NeedsRehash tells the caller to store a fresh one
// after the next successful sign-in.
//
// scrypt at N = 2^15, r = 8, p = 1 is 32 MiB and roughly 50-150 ms of one core per attempt on the
// kind of machine people self-host on: slow enough that a stolen db.json is expensive to crack,
// cheap enough for a Raspberry Pi to sign someone in. Because every attempt costs that much, the
// number running at once is capped (slots) and the queue behind it is short (queue): past that the
// caller gets ErrBusy rather than the process being walked into its memory limit by a burst of
// logins. Callers run the hash inside core.Yield, so this package is the exception to the event
// loop and carries its own small lock for the slots.
package password

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"app/core"
	"golang.org/x/crypto/scrypt"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
	"golang.org/x/text/unicode/norm"
)

const (
	MinLength = 10
	// Long passphrases are the point, so the cap is only there to bound the work: scrypt runs its
	// input through PBKDF2 first, and a 5 MiB "password" would be hashed in full.
	MaxLength = 256
)

type scryptParams struct{ ln, r, p int }

var defaultParams = scryptParams{ln: 15, r: 8, p: 1}

const (
	keyLen    = 32
	saltBytes = 16
	slots     = 2
	queue     = 32
)

// ErrBusy is password.js's BusyError: every scrypt slot and the queue behind them are taken. It
// carries the exact answer server.js gives it, so a handler can just return core.Fail(err).
var ErrBusy = &core.APIError{
	Status:  503,
	Body:    core.Obj{"error": "the server is busy, try again in a moment", "code": "busy"},
	Headers: map[string]string{"Retry-After": "2"},
}

var (
	slotCh  = make(chan struct{}, slots) // one token per running hash
	qmu     sync.Mutex
	waiting int
)

// acquire takes a slot, waiting in the short queue behind them; a full queue is ErrBusy.
func acquire() error {
	select {
	case slotCh <- struct{}{}:
		return nil
	default:
	}
	qmu.Lock()
	if waiting >= queue {
		qmu.Unlock()
		return ErrBusy
	}
	waiting++
	qmu.Unlock()
	slotCh <- struct{}{}
	qmu.Lock()
	waiting--
	qmu.Unlock()
	return nil
}

func release() { <-slotCh }

func rawScrypt(secret string, salt []byte, p scryptParams, keylen int) ([]byte, error) {
	return scrypt.Key([]byte(secret), salt, 1<<p.ln, p.r, p.p, keylen)
}

// scryptPooled is Node's scrypt running on the libuv pool (four threads by default), which also
// serves fs and dns work for everything else; two slots leave the rest of the server room to
// breathe.
func scryptPooled(secret string, salt []byte, p scryptParams, keylen int) ([]byte, error) {
	if err := acquire(); err != nil {
		return nil, err
	}
	defer release()
	return rawScrypt(secret, salt, p, keylen)
}

// normalize is NFKC, so the same passphrase typed on two keyboards (a composed "é" on one, "e" plus
// a combining accent on the other) is the same passphrase. Nothing else is changed: no trimming, no
// case folding — every character someone chose is part of the secret.
func normalize(pw string) string { return norm.NFKC.String(pw) }

// PasswordLength counts the characters of pw after normalization.
func PasswordLength(pw string) int { return utf8.RuneCountInString(normalize(pw)) }

func format(salt, key []byte) string {
	p := defaultParams
	return "$scrypt$v=1$ln=" + strconv.Itoa(p.ln) + ",r=" + strconv.Itoa(p.r) + ",p=" + strconv.Itoa(p.p) +
		"$" + base64.StdEncoding.EncodeToString(salt) + "$" + base64.StdEncoding.EncodeToString(key)
}

func HashPassword(pw string) (string, error) {
	salt := make([]byte, saltBytes)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key, err := scryptPooled(normalize(pw), salt, defaultParams, keyLen)
	if err != nil {
		return "", err
	}
	return format(salt, key), nil
}

type storedHash struct {
	params scryptParams
	salt   []byte
	key    []byte
}

var storedRe = regexp.MustCompile(`^\$scrypt\$v=1\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+=*)\$([A-Za-z0-9+/]+=*)$`)

func parse(stored string) *storedHash {
	m := storedRe.FindStringSubmatch(stored)
	if m == nil {
		return nil
	}
	p := scryptParams{ln: atoi(m[1]), r: atoi(m[2]), p: atoi(m[3])}
	// Bounds on what a stored string may ask for, so a hand-edited db.json cannot make one sign-in
	// allocate more than 256 MiB or spin for minutes.
	if p.ln < 10 || p.ln > 17 || p.r < 1 || p.r > 16 || p.p < 1 || p.p > 16 {
		return nil
	}
	if 128*(1<<p.ln)*p.r > 256*1024*1024 {
		return nil
	}
	salt := decodeB64(m[4])
	key := decodeB64(m[5])
	if len(salt) < 8 || len(key) < 16 || len(key) > 128 {
		return nil
	}
	return &storedHash{params: p, salt: salt, key: key}
}

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

// decodeB64 is Buffer.from(s, 'base64'): padding is optional, and a stray trailing character is
// dropped rather than refusing the whole hash.
func decodeB64(s string) []byte {
	if b, err := base64.StdEncoding.DecodeString(s); err == nil {
		return b
	}
	s = strings.TrimRight(s, "=")
	if len(s)%4 == 1 {
		s = s[:len(s)-1]
	}
	if b, err := base64.RawStdEncoding.DecodeString(s); err == nil {
		return b
	}
	return nil
}

// A well-formed hash of a random secret nobody knows. Signing in as a name that has no password
// runs the same scrypt against this, so the answer takes as long either way and the response time
// does not say which names exist. Made once, outside the slots, so that a full queue cannot leave
// it broken for good.
var (
	dummyMu sync.Mutex
	dummy   string
)

func dummyHash() (string, error) {
	dummyMu.Lock()
	defer dummyMu.Unlock()
	if dummy != "" {
		return dummy, nil
	}
	salt := make([]byte, saltBytes)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	secret := make([]byte, 24)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	key, err := rawScrypt(base64.StdEncoding.EncodeToString(secret), salt, defaultParams, keyLen)
	if err != nil {
		return "", err
	}
	dummy = format(salt, key)
	return dummy, nil
}

// VerifyPassword is true only when pw matches stored. A missing or malformed stored does the same
// work against the dummy hash and answers false. A full pool answers ErrBusy.
func VerifyPassword(pw, stored string) (bool, error) {
	real := parse(stored)
	h := real
	if h == nil {
		d, err := dummyHash()
		if err != nil {
			return false, err
		}
		h = parse(d)
	}
	// Derived at the length the stored key has, so a hash made with another key length still verifies.
	key, err := scryptPooled(normalize(pw), h.salt, h.params, len(h.key))
	if err != nil {
		return false, err
	}
	return real != nil && subtle.ConstantTimeCompare(key, h.key) == 1, nil
}

// WarmUp makes the dummy hash now, so the first sign-in with an unknown name is not the one that
// pays for it. It blocks for one scrypt; call it in a goroutine at startup.
func WarmUp() { _, _ = dummyHash() }

func NeedsRehash(stored string) bool {
	h := parse(stored)
	return h == nil || h.params != defaultParams
}

// NameKey is how names compare for password sign-in: NFKC, then trimmed and case-folded, so "Ana",
// "ana " and "ＡＮＡ" are one name. The stored display name is never changed.
func NameKey(name string) string { return lower(strings.TrimSpace(normalize(name))) }

// lower is JavaScript's String#toLowerCase: Unicode's default case conversion, which is
// context-sensitive where Go's strings.ToLower is not (Greek final sigma).
var lower = cases.Lower(language.Und).String

/* ------------------------------------------------------------------ e-mail ----------------

   An optional second name to sign in with. Nothing is ever sent to it — no verification, no reset
   mail; an admin's code stays the only reset — so it is only ever compared, the way a name is: the
   same fold as NameKey (NFKC, trimmed, lower-cased). Lower-casing the local part is stricter than
   RFC 5321 allows, and what every mail provider people actually use does anyway; two profiles on
   one instance told apart only by the case of their address is not a thing worth supporting. The
   syntax check is deliberately loose — one "@", something before it, a dotted domain after it, no
   spaces or brackets — because nothing here delivers mail and a stricter rule would only refuse
   real addresses. 254 is the longest address SMTP can carry. */

const EmailMax = 254

// The lookahead of the JS original (1 to 253 characters left after the "@") is implied by the
// EmailMax check, which runs before this matches.
var emailRe = regexp.MustCompile(`^[^\s@<>()\[\]\\,;:"]{1,64}@[^\s@<>()\[\]\\,;:"._-][^\s@<>()\[\]\\,;:"]*\.[^\s@<>()\[\]\\,;:".]{2,}$`)

// NormalizeEmail is the stored form of an address, or "" when it is not one.
func NormalizeEmail(raw any) string {
	s, ok := raw.(string)
	if !ok {
		return ""
	}
	e := NameKey(s)
	if e == "" || utf8.RuneCountInString(e) > EmailMax || !emailRe.MatchString(e) || strings.Contains(e, "..") {
		return ""
	}
	return e
}

// MaskEmail is what the audit log and the console may say about an address: its first character and
// its domain's, nothing that would let someone reading the log write to it.
func MaskEmail(e string) string {
	local, domain, _ := strings.Cut(e, "@")
	return firstOr(local, "?") + "…@" + firstOr(domain, "?") + "…"
}

func firstOr(s, def string) string {
	for _, r := range s {
		return string(r)
	}
	return def
}

/* ------------------------------------------------------------------ policy ----------------

   Length first, which is what actually matters; then a short list of the passwords every guessing
   script tries first. The list only has to hold entries of MinLength or more — the rest are already
   too short — plus the stems people pad with digits and a "!" to get past a length rule. A
   leaked-password database would be better and is deliberately not bundled: it is megabytes, and an
   instance that locks an account after a handful of wrong guesses is not where the long tail of
   that list gets tried. */

var common = toSet(
	"1234567890", "0987654321", "12345678910", "123456789012", "1234567890123", "11111111111",
	"1111111111", "0000000000", "9999999999", "1q2w3e4r5t", "1q2w3e4r5t6y", "q1w2e3r4t5",
	"qwertyuiop", "qwertyuiop[]", "asdfghjkl;", "asdfghjkl", "zxcvbnm,./", "1qaz2wsx3edc",
	"qazwsxedc123", "qwerty123456", "qwertz123456", "azerty123456", "password12", "password123",
	"password1234", "password12345", "passw0rd123", "iloveyou123", "abcdefghij", "abcd123456",
	"abc1234567", "a1b2c3d4e5", "aaaaaaaaaa", "princess123", "football123", "baseball123",
	"sunshine123", "superman123", "welcome123", "welcome1234", "letmein123", "trustno1234",
	"changeme123", "administrator", "opengym123", "opengym1234", "qwerty1234567", "123qweasdzxc",
	"zaq12wsxcde3", "1q2w3e4r5t6y7u", "q1w2e3r4t5y6", "123123123123", "1234512345",
	"123456123456", "monkey12345", "dragon12345", "master12345", "shadow12345", "michael123",
	"jennifer123", "computer123", "starwars123", "whatever123", "freedom1234", "pokemon1234",
	"liverpool123", "chelsea1234", "arsenal1234", "barcelona123", "realmadrid123", "juventus123",
	"hallo12345", "passwort123", "passwort1234", "motdepasse123", "contrasena123", "contraseña123",
	"senha123456", "parola12345", "haslo123456", "wachtwoord123", "salasana123", "gymgymgym1",
)

var stems = toSet(
	"password", "passwort", "passw0rd", "motdepasse", "contrasena", "contraseña", "senha", "parola",
	"haslo", "wachtwoord", "salasana", "qwerty", "qwertz", "azerty", "qwertyuiop", "asdfgh",
	"letmein", "welcome", "iloveyou", "admin", "administrator", "changeme", "opengym", "gym",
	"workout", "fitness", "dragon", "monkey", "football", "baseball", "sunshine", "princess",
	"superman", "batman", "master", "shadow", "trustno", "abc", "abcdef", "secret", "login",
)

func toSet(words ...string) map[string]bool {
	m := make(map[string]bool, len(words))
	for _, w := range words {
		m[w] = true
	}
	return m
}

// PasswordProblem is why a password may not be used, as a short code the client translates — or ""
// when it is fine. name is the profile name it will sign in with: that name plus a few digits is
// not a password.
func PasswordProblem(pw any, name string) string {
	s, ok := pw.(string)
	if !ok {
		return "too-short"
	}
	n := PasswordLength(s)
	if n < MinLength {
		return "too-short"
	}
	if n > MaxLength {
		return "too-long"
	}
	low := lower(normalize(s))
	if distinct(low) <= 2 { // "aaaaaaaaaa", "abababababab"
		return "too-common"
	}
	if common[low] {
		return "too-common"
	}
	// Letters of any script count as the stem; what a length rule gets padded with does not.
	stem := strings.TrimFunc(low, func(r rune) bool { return !unicode.IsLetter(r) })
	if stems[stem] { // "Password123!", "qwerty.2024"
		return "too-common"
	}
	k := NameKey(name)
	if utf8.RuneCountInString(k) >= 3 && stem == k { // "ana.2024.2024"
		return "too-common"
	}
	return ""
}

// distinct is new Set(s).size, counted the way JS counts.
func distinct(s string) int {
	seen := make(map[rune]bool, len(s))
	for _, r := range s {
		seen[r] = true
	}
	return len(seen)
}

/* ----------------------------------------------------------------- reset codes -------------

   What an admin hands someone who can no longer get in. 12 characters from the pairing-code
   alphabet (no 0/O/1/I) is 60 bits: it is read off a screen and typed once, and it lives a day, so
   the per-address throttle is all that needs to stand in front of it — a per-name pause would only
   let a stranger keep the real code refused. Stored only as a SHA-256 — the code is random, so a
   slow hash would add nothing but a second way to exhaust the server. */

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

const ResetTTLMs = 24 * 3600000

func MakeResetCode() (string, error) {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	// 256 is a multiple of 32, so the modulo is unbiased.
	raw := make([]byte, len(b))
	for i, x := range b {
		raw[i] = alphabet[int(x)%len(alphabet)]
	}
	return string(raw[0:4]) + "-" + string(raw[4:8]) + "-" + string(raw[8:]), nil
}

func cleanCode(code string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(code) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func HashResetCode(code string) string {
	sum := sha256.Sum256([]byte("opengym-reset:" + cleanCode(code)))
	return hex.EncodeToString(sum[:])
}

// ResetCodeMatches compares code against a stored {h, exp}, in constant time.
func ResetCodeMatches(code string, stored core.Obj) bool {
	h, ok := stored["h"].(string)
	if !ok || !(core.Num(stored, "exp") > core.NowMs()) {
		return false
	}
	a, err := hex.DecodeString(HashResetCode(code))
	if err != nil {
		return false
	}
	b, err := hex.DecodeString(h)
	if err != nil {
		return false
	}
	return len(a) == len(b) && subtle.ConstantTimeCompare(a, b) == 1
}
