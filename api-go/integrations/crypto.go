// Package integrations is the integrations framework: the sealed connection store, the delivery
// outbox with its retries, back-off and rate limits, and (in later files) the events, providers and
// the hub that ties them together. It is the port of api/integrations/.
package integrations

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"app/core"
)

// Secrets at rest for the integrations: a webhook's URL (Home Assistant puts its own secret in
// the path) and signing secret. AES-256-GCM with a key derived from the server's own secret
// (DATA_DIR/secret, the one that signs the session cookies), so there is no second key file to
// lose. Each value gets a fresh 96-bit nonce, and the user id and field name are bound in as
// associated data: a sealed value copied into another profile's file, or into another field,
// does not open.
//
// Changing ./data/secret signs everyone out and also makes these unreadable; the connections then
// show "Needs attention" (docs/INTEGRATIONS.md).

const sealedVersion = "v1"

// ErrNoSecret is deriveKey's throw: a server secret shorter than 16 characters is not one.
var ErrNoSecret = errors.New("integrations: server secret missing")

var b64 = base64.RawURLEncoding

// DeriveKey is the 32-byte key, derived (HKDF-SHA256) so it is never the session key itself.
func DeriveKey(secret string) ([]byte, error) {
	if len(secret) < 16 {
		return nil, ErrNoSecret
	}
	return hkdf.Key(sha256.New, []byte(secret), []byte("opengym-integrations"), "connections v1", 32)
}

// Seal is "v1.<nonce>.<tag>.<ciphertext>", all base64url. `aad` ties it to where it is stored.
// A key that is not 32 bytes panics, as Node's createCipheriv throws.
func Seal(key []byte, plain, aad string) string {
	iv := randomBytes(12)
	gcm, err := gcmOf(key)
	if err != nil {
		panic(err)
	}
	out := gcm.Seal(nil, iv, []byte(plain), []byte(aad))
	tag := out[len(out)-gcm.Overhead():]
	return sealedVersion + "." + b64.EncodeToString(iv) + "." + b64.EncodeToString(tag) + "." +
		b64.EncodeToString(out[:len(out)-gcm.Overhead()])
}

// Open is the plain text, or false when it cannot be opened (another key, another place,
// tampered, not a sealed string at all).
func Open(key []byte, sealed any, aad string) (string, bool) {
	s, ok := sealed.(string)
	if !ok {
		return "", false
	}
	parts := strings.Split(s, ".")
	if len(parts) < 4 || parts[0] != sealedVersion || parts[1] == "" || parts[2] == "" {
		return "", false
	}
	iv, err1 := b64.DecodeString(parts[1])
	tag, err2 := b64.DecodeString(parts[2])
	ct, err3 := b64.DecodeString(parts[3])
	gcm, err := gcmOf(key)
	if err1 != nil || err2 != nil || err3 != nil || err != nil {
		return "", false
	}
	plain, err := gcm.Open(nil, iv, append(ct, tag...), []byte(aad))
	if err != nil {
		return "", false
	}
	return string(plain), true
}

// NewSecret is a new signing secret, shown to its owner once.
func NewSecret() string { return "ogwh_" + b64.EncodeToString(randomBytes(24)) }

// NewID is an id that says nothing about its owner. The prefix defaults to "c".
func NewID(prefix ...string) string {
	p := "c"
	if len(prefix) > 0 {
		p = prefix[0]
	}
	return p + "_" + b64.EncodeToString(randomBytes(9))
}

var signatureHeader = regexp.MustCompile(`^t=(\d+),v1=([0-9a-f]{64})$`)

// Signature is the webhook signature: HMAC-SHA256 over "<timestamp>.<body>" with the webhook's
// secret, sent as `X-OpenGym-Signature: t=<unix seconds>,v1=<hex>`. The timestamp inside the
// signed text lets a receiver refuse a replayed delivery (docs/INTEGRATIONS.md has a checker).
func Signature(secret, body string, ts ...int64) string {
	t := int64(math.Floor(core.NowMs() / 1000))
	if len(ts) > 0 {
		t = ts[0]
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(t, 10) + "." + body))
	return fmt.Sprintf("t=%d,v1=%s", t, hex.EncodeToString(mac.Sum(nil)))
}

// VerifyOpts are verifySignature's options: now is core.NowMs(), toleranceSec is 300.
type VerifyOpts struct {
	Now          float64
	ToleranceSec float64
}

// VerifySignature is the receiver's side of Signature: constant-time, with a clock window.
func VerifySignature(secret, body, header string, opts ...VerifyOpts) bool {
	o := VerifyOpts{Now: core.NowMs(), ToleranceSec: 300}
	if len(opts) > 0 {
		if opts[0].Now != 0 {
			o.Now = opts[0].Now
		}
		if opts[0].ToleranceSec != 0 {
			o.ToleranceSec = opts[0].ToleranceSec
		}
	}
	m := signatureHeader.FindStringSubmatch(header)
	if m == nil {
		return false
	}
	ts, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil || math.Abs(o.Now/1000-float64(ts)) > o.ToleranceSec {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(m[1] + "." + body))
	want := mac.Sum(nil)
	got, err := hex.DecodeString(m[2])
	return err == nil && hmac.Equal(got, want)
}

func gcmOf(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}
