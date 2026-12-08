// The software authenticator the api tests use (api/test/soft-passkey.mjs), and the little harness
// every test here goes through: a fresh app with only this package's routes, a session cookie minted
// the way the sign-in routes mint one, and an audit reader.

package passkeyroutes_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"app/core"
	"app/passkeyroutes"
	"app/platform"
	"app/tests"
)

type softKey struct {
	key     *ecdsa.PrivateKey
	raw     []byte
	counter uint32
}

func newSoftKey(t *testing.T) *softKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		t.Fatal(err)
	}
	return &softKey{key: key, raw: id}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

// id is the credential id the app and db.json carry.
func (k *softKey) id() string { return b64(k.raw) }

func cborHead(major byte, n int) []byte {
	switch {
	case n < 24:
		return []byte{major<<5 | byte(n)}
	case n < 256:
		return []byte{major<<5 | 24, byte(n)}
	default:
		return []byte{major<<5 | 25, byte(n >> 8), byte(n)}
	}
}

func cborText(s string) []byte  { return append(cborHead(3, len(s)), s...) }
func cborBytes(b []byte) []byte { return append(cborHead(2, len(b)), b...) }
func cborUint(n int) []byte     { return cborHead(0, n) }
func cborNegative(n int) []byte { return cborHead(1, n) } // value -1-n
func concat(parts ...[]byte) []byte {
	var out []byte
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

// cose is the credential public key: EC2, ES256, P-256, x and y.
func (k *softKey) cose() []byte {
	x := k.key.PublicKey.X.FillBytes(make([]byte, 32))
	y := k.key.PublicKey.Y.FillBytes(make([]byte, 32))
	return concat([]byte{0xa5},
		cborUint(1), cborUint(2), // kty: EC2
		cborUint(3), cborNegative(6), // alg: -7 (ES256)
		cborNegative(0), cborUint(1), // crv: P-256
		cborNegative(1), cborBytes(x),
		cborNegative(2), cborBytes(y),
	)
}

// row is this key as a db.creds row, the way register/verify stores one.
func (k *softKey) row(userID string, extra core.Obj) core.Obj {
	row := core.Obj{
		"id": k.id(), "userId": userID, "publicKey": b64(k.cose()),
		"counter": float64(0), "transports": core.Arr{"internal"},
	}
	for key, v := range extra {
		row[key] = v
	}
	return row
}

// attestation is what navigator.credentials.create() hands back, serialised the way lib/api.js does.
func (k *softKey) attestation(challenge, origin string) map[string]any {
	clientData, _ := json.Marshal(map[string]any{
		"type": "webauthn.create", "challenge": challenge, "origin": origin, "crossOrigin": false,
	})
	rpHash := sha256.Sum256([]byte(core.RPID))
	authData := concat(rpHash[:], []byte{0x45}, make([]byte, 4), make([]byte, 16),
		[]byte{byte(len(k.raw) >> 8), byte(len(k.raw))}, k.raw, k.cose())
	attObj := concat([]byte{0xa3},
		cborText("fmt"), cborText("none"),
		cborText("attStmt"), []byte{0xa0},
		cborText("authData"), cborBytes(authData),
	)
	return map[string]any{
		"id": k.id(), "rawId": k.id(), "type": "public-key",
		"clientExtensionResults": map[string]any{},
		"response": map[string]any{
			"clientDataJSON": b64(clientData), "attestationObject": b64(attObj),
			"transports": []any{"internal", "hybrid"},
		},
	}
}

// assertion is what navigator.credentials.get() hands back.
func (k *softKey) assertion(challenge string) map[string]any {
	return k.assertionAt(challenge, core.Origin)
}

func (k *softKey) assertionAt(challenge, origin string) map[string]any {
	clientData, _ := json.Marshal(map[string]any{
		"type": "webauthn.get", "challenge": challenge, "origin": origin, "crossOrigin": false,
	})
	k.counter++
	counter := make([]byte, 4)
	binary.BigEndian.PutUint32(counter, k.counter)
	rpHash := sha256.Sum256([]byte(core.RPID))
	authData := concat(rpHash[:], []byte{0x05}, counter)
	clientHash := sha256.Sum256(clientData)
	digest := sha256.Sum256(concat(authData, clientHash[:]))
	sig, err := ecdsa.SignASN1(rand.Reader, k.key, digest[:])
	if err != nil {
		panic(err)
	}
	return map[string]any{
		"id": k.id(), "rawId": k.id(), "type": "public-key",
		"clientExtensionResults": map[string]any{},
		"response": map[string]any{
			"clientDataJSON": b64(clientData), "authenticatorData": b64(authData),
			"signature": b64(sig), "userHandle": nil,
		},
	}
}

/* ---------- the harness ---------- */

func newApp(t *testing.T, env map[string]string) *laraveltest.Client {
	t.Helper()
	return tests.NewWith(t, env, passkeyroutes.Routes)
}

// cookie is a session for uid, the way core.SessionCookie writes one.
func cookie(uid string) string {
	return core.CookieName() + "=" + core.MakeSession(core.UserByID(uid), "c", 0)
}

// as is a client signed in as uid, counted against ip.
func as(app *laraveltest.Client, uid, ip string) *laraveltest.Client {
	return app.WithIP(ip).WithHeader("Cookie", cookie(uid))
}

func addUser(t *testing.T, id, name string, extra core.Obj) core.Obj {
	t.Helper()
	user := core.Obj{"id": id, "name": name, "created": core.ISO(core.NowMs())}
	for k, v := range extra {
		user[k] = v
	}
	core.Append("users", user)
	return user
}

func addCred(t *testing.T, key *softKey, uid string, extra core.Obj) core.Obj {
	t.Helper()
	row := key.row(uid, extra)
	core.Append("creds", row)
	return row
}

func saveDB(t *testing.T) {
	t.Helper()
	if err := core.SaveDB(); err != nil {
		t.Fatal(err)
	}
}

// status checks the status and returns the body as a map.
func status(t *testing.T, res *webtest.Response, want int) map[string]any {
	t.Helper()
	if res.Status != want {
		t.Fatalf("status %d, want %d: %s", res.Status, want, res.Body)
	}
	return res.JSON[map[string]any]()
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if !sameJSON(got, want) {
		t.Fatalf("%s: got %#v, want %#v", what, got, want)
	}
}

func sameJSON(a, b any) bool {
	x, err1 := json.Marshal(a)
	y, err2 := json.Marshal(b)
	return err1 == nil && err2 == nil && string(x) == string(y)
}

// audit is the log, as the rows the JS tests read.
func audit(t *testing.T) []core.Obj {
	t.Helper()
	return platform.AuditLines()
}

func auditHas(t *testing.T, ev string, fields core.Obj) bool {
	t.Helper()
	for _, row := range audit(t) {
		if core.Str(row, "ev") != ev {
			continue
		}
		match := true
		for k, v := range fields {
			if !sameJSON(row[k], v) {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

func credByID(id string) core.Obj {
	for _, c := range core.Records(core.Table("creds")) {
		if core.Str(c, "id") == id {
			return c
		}
	}
	return nil
}

// cellIDs is the ids of a passkey list as the JS test maps them.
func cellIDs(v any) []string {
	out := []string{}
	for _, p := range core.Records(v) {
		out = append(out, core.Str(p, "id"))
	}
	return out
}

// stepUp is a passkey assertion made for this request, the way Settings confirms before adding.
func stepUp(t *testing.T, app *laraveltest.Client, key *softKey, ip string) core.Obj {
	t.Helper()
	body := status(t, app.WithIP(ip).PostJSON("/api/login/options", core.Obj{}), 200)
	options := core.Sub(body, "options")
	return core.Obj{"cid": body["cid"], "credential": key.assertion(core.Str(options, "challenge"))}
}
