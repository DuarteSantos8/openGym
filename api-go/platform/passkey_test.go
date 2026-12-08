package platform

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"testing"

	"app/core"
)

// A software authenticator: a P-256 key that makes "none" attestations and assertions the way a
// browser's would, for the passkey step-up and registration paths (the JS tests' soft-passkey).
type softKey struct {
	key     *ecdsa.PrivateKey
	id      []byte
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
	return &softKey{key: key, id: id}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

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

func (k *softKey) attestation(challenge, origin string) map[string]any {
	clientData, _ := json.Marshal(map[string]any{
		"type": "webauthn.create", "challenge": challenge, "origin": origin, "crossOrigin": false,
	})
	rpHash := sha256.Sum256([]byte(core.RPID))
	authData := concat(rpHash[:], []byte{0x45}, make([]byte, 4), make([]byte, 16),
		[]byte{byte(len(k.id) >> 8), byte(len(k.id))}, k.id, k.cose())
	attObj := concat([]byte{0xa3},
		cborText("fmt"), cborText("none"),
		cborText("attStmt"), []byte{0xa0},
		cborText("authData"), cborBytes(authData),
	)
	return map[string]any{
		"id": b64(k.id), "rawId": b64(k.id), "type": "public-key",
		"clientExtensionResults": map[string]any{},
		"response": map[string]any{
			"clientDataJSON": b64(clientData), "attestationObject": b64(attObj),
			"transports": []any{"internal", "hybrid"},
		},
	}
}

func (k *softKey) assertion(challenge, origin string) map[string]any {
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
		"id": b64(k.id), "rawId": b64(k.id), "type": "public-key",
		"clientExtensionResults": map[string]any{},
		"response": map[string]any{
			"clientDataJSON": b64(clientData), "authenticatorData": b64(authData),
			"signature": b64(sig), "userHandle": nil,
		},
	}
}

func TestPasskeyRegistrationAndStepUp(t *testing.T) {
	core.RPID, core.Origin, core.RPName = "localhost", "http://localhost:8080", "openGym"
	key := newSoftKey(t)
	user := core.Obj{"id": "u_soft", "name": "Ana"}
	core.DB = core.Obj{"users": core.Arr{user}, "creds": core.Arr{}}

	challenge := b64([]byte("0123456789abcdef0123456789abcdef"))
	cred, res := NewPasskey(nil, core.Obj{"challenge": challenge},
		core.Obj{"credential": key.attestation(challenge, core.Origin), "name": "Laptop"},
		"auth.register.fail", user)
	if res != nil || cred == nil {
		t.Fatalf("registration answered %v", res)
	}
	if core.Str(cred, "id") != b64(key.id) || core.Str(cred, "publicKey") == "" || cred["name"] != "Laptop" {
		t.Fatalf("credential %v", cred)
	}
	row := core.Clone(cred)
	row["userId"] = "u_soft"
	core.DB["creds"] = append(core.DB["creds"].(core.Arr), row)

	second := b64([]byte("fedcba9876543210fedcba9876543210"))
	cid := PutChallenge(core.Obj{"kind": "login", "challenge": second})
	if !PasskeyStepUp(user, core.Obj{"cid": cid, "credential": key.assertion(second, core.Origin)}) {
		t.Fatal("a fresh assertion by the profile's own passkey proves it")
	}
	if core.Str(row, "lastUsed") == "" || core.Num(row, "counter") != 1 {
		t.Fatalf("counter and last use recorded: %v", row)
	}

	// A passkey assertion made at another origin does not verify.
	third := b64([]byte("11111111111111111111111111111111"))
	cid = PutChallenge(core.Obj{"kind": "login", "challenge": third})
	if PasskeyStepUp(user, core.Obj{"cid": cid, "credential": key.assertion(third, "http://evil.example")}) {
		t.Fatal("an assertion at another origin is refused")
	}

	// And a challenge of the wrong ceremony is never taken.
	cid = PutChallenge(core.Obj{"kind": "register", "challenge": third})
	if PasskeyStepUp(user, core.Obj{"cid": cid, "credential": key.assertion(third, core.Origin)}) {
		t.Fatal("only a login challenge steps up")
	}
}
