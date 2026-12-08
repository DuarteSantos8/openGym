/* The stable per-profile pseudonym a payload carries instead of the uid: never the uid, never
 * reversible, the same across jobs. Keyed on the instance secret so two instances never mint the
 * same handle for the same uid. Ported from api/coach/handle.js. */

package coachrun

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"

	"app/core"
)

const HandleLength = 16

// HandleFor is the handle a payload carries for uid. A missing or unreadable DATA_DIR/secret is
// an error: minting a handle that is not keyed on the instance secret would be a different,
// weaker one.
func HandleFor(uid string) (string, error) {
	secret, err := os.ReadFile(filepath.Join(dataDir(), "secret"))
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, []byte(strings.TrimSpace(string(secret))))
	mac.Write([]byte("coach-handle:" + uid))
	sum := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return sum[:HandleLength], nil
}

// dataDir is the JS module's `process.env.DATA_DIR || '/data'`, read per call so a test's own
// directory is the one used.
func dataDir() string { return core.EnvOr("DATA_DIR", "/data") }
