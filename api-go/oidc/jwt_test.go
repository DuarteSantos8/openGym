package oidc

// The ID token check (jwt.go), one rule per assertion: the port of the jwt cases in
// api/test/oidc-jwt.test.js. Keys and tokens are built here with crypto/rsa, crypto/ecdsa and
// crypto/ed25519, the way api/test/mock-oidc.mjs builds them with node:crypto.

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"math/big"
	"strings"
	"testing"

	"app/core"
)

const jwtTestIss = "https://id.example.com"

var (
	jwtNowMs            = core.NowMs()
	jwtT0               = int64(jwtNowMs / 1000)
	jwtRSAPriv          = jwtMustRSA(2048)
	jwtECPriv           = jwtMustEC()
	jwtEdPub, jwtEdPriv = jwtMustEd()
	jwtJWKS             = core.Obj{"keys": core.Arr{
		jwtRSAJWK(&jwtRSAPriv.PublicKey, "r1", "RS256"),
		jwtECJWK(&jwtECPriv.PublicKey, "e1", "ES256"),
		jwtEdJWK(jwtEdPub, "d1", "EdDSA"),
		jwtRSAJWK(&jwtRSAPriv.PublicKey, "p1", "PS256"),
	}}
)

func jwtMustRSA(bits int) *rsa.PrivateKey {
	k, err := rsa.GenerateKey(rand.Reader, bits)
	if err != nil {
		panic(err)
	}
	return k
}

func jwtMustEC() *ecdsa.PrivateKey {
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		panic(err)
	}
	return k
}

func jwtMustEd() (ed25519.PublicKey, ed25519.PrivateKey) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		panic(err)
	}
	return pub, priv
}

func jwtB64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func jwtRSAJWK(pub *rsa.PublicKey, kid, alg string) core.Obj {
	return core.Obj{"kty": "RSA", "n": jwtB64(pub.N.Bytes()), "e": jwtB64(big.NewInt(int64(pub.E)).Bytes()),
		"kid": kid, "alg": alg, "use": "sig"}
}

func jwtECJWK(pub *ecdsa.PublicKey, kid, alg string) core.Obj {
	size := (pub.Curve.Params().BitSize + 7) / 8
	return core.Obj{"kty": "EC", "crv": "P-256", "x": jwtB64(jwtPad(pub.X.Bytes(), size)),
		"y": jwtB64(jwtPad(pub.Y.Bytes(), size)), "kid": kid, "alg": alg, "use": "sig"}
}

func jwtEdJWK(pub ed25519.PublicKey, kid, alg string) core.Obj {
	return core.Obj{"kty": "OKP", "crv": "Ed25519", "x": jwtB64(pub), "kid": kid, "alg": alg, "use": "sig"}
}

func jwtPad(b []byte, n int) []byte {
	if len(b) >= n {
		return b
	}
	return append(make([]byte, n-len(b)), b...)
}

func jwtBase() core.Obj {
	return core.Obj{"iss": jwtTestIss, "aud": "og", "sub": "abc", "nonce": "n-1",
		"iat": float64(jwtT0), "exp": float64(jwtT0 + 300)}
}

func jwtOpts() VerifyOptions {
	return VerifyOptions{
		Jwks: jwtJWKS, Issuer: jwtTestIss, ClientId: "og", Nonce: "n-1",
		Algs: []string{"RS256", "ES256", "EdDSA", "PS256"}, Now: jwtNowMs,
	}
}

// jwtSign is mock-oidc.mjs's signJwt: the header and claims, then the signature in the shape the
// algorithm uses (P1363 for ES256, the raw 64 bytes for EdDSA).
func jwtSign(t *testing.T, alg, kid string, claims core.Obj, key any) string {
	t.Helper()
	hb, err := core.Marshal(core.Obj{"alg": alg, "kid": kid, "typ": "JWT"})
	if err != nil {
		t.Fatal(err)
	}
	cb, err := core.Marshal(claims)
	if err != nil {
		t.Fatal(err)
	}
	data := jwtB64(hb) + "." + jwtB64(cb)
	var sig []byte
	switch k := key.(type) {
	case *rsa.PrivateKey:
		digest := sha256.Sum256([]byte(data))
		if alg == "PS256" {
			sig, err = rsa.SignPSS(rand.Reader, k, crypto.SHA256, digest[:], &rsa.PSSOptions{SaltLength: rsa.PSSSaltLengthEqualsHash})
		} else {
			sig, err = rsa.SignPKCS1v15(rand.Reader, k, crypto.SHA256, digest[:])
		}
	case *ecdsa.PrivateKey:
		digest := sha256.Sum256([]byte(data))
		var r, s *big.Int
		r, s, err = ecdsa.Sign(rand.Reader, k, digest[:])
		if err == nil {
			size := (k.Curve.Params().BitSize + 7) / 8
			sig = append(jwtPad(r.Bytes(), size), jwtPad(s.Bytes(), size)...)
		}
	case ed25519.PrivateKey:
		sig = ed25519.Sign(k, []byte(data))
	default:
		t.Fatalf("no signer for %T", key)
	}
	if err != nil {
		t.Fatal(err)
	}
	return data + "." + jwtB64(sig)
}

func jwtCode(t *testing.T, err error) string {
	t.Helper()
	var oe *OidcError
	if !errors.As(err, &oe) {
		return ""
	}
	return oe.Code
}

func jwtRefused(t *testing.T, err error, want string) {
	t.Helper()
	if got := jwtCode(t, err); got != want {
		t.Fatalf("want code %q, got %v", want, err)
	}
}

func TestGoodTokenPasses(t *testing.T) {
	for _, c := range []struct {
		alg, kid string
		key      any
	}{
		{"RS256", "r1", jwtRSAPriv},
		{"ES256", "e1", jwtECPriv},
		{"EdDSA", "d1", jwtEdPriv},
		{"PS256", "p1", jwtRSAPriv},
	} {
		t.Run(c.alg, func(t *testing.T) {
			claims, err := VerifyIdToken(jwtSign(t, c.alg, c.kid, jwtBase(), c.key), jwtOpts())
			if err != nil {
				t.Fatalf("a good token was refused: %v", err)
			}
			if core.Str(claims, "sub") != "abc" {
				t.Fatalf("sub = %q", core.Str(claims, "sub"))
			}
		})
	}
}

func TestSignatureRefusals(t *testing.T) {
	t.Run("another key", func(t *testing.T) {
		other := jwtMustRSA(2048)
		_, err := VerifyIdToken(jwtSign(t, "RS256", "r1", jwtBase(), other), jwtOpts())
		jwtRefused(t, err, "signature")
	})
	good := jwtSign(t, "RS256", "r1", jwtBase(), jwtRSAPriv)
	parts := strings.Split(good, ".")

	t.Run("a flipped byte", func(t *testing.T) {
		sig, err := base64.RawURLEncoding.DecodeString(parts[2])
		if err != nil {
			t.Fatal(err)
		}
		sig[10] ^= 1
		_, err = VerifyIdToken(parts[0]+"."+parts[1]+"."+jwtB64(sig), jwtOpts())
		jwtRefused(t, err, "signature")
	})
	t.Run("a payload swapped under the same signature", func(t *testing.T) {
		claims := jwtBase()
		claims["sub"] = "admin"
		cb, err := core.Marshal(claims)
		if err != nil {
			t.Fatal(err)
		}
		_, err = VerifyIdToken(parts[0]+"."+jwtB64(cb)+"."+parts[2], jwtOpts())
		jwtRefused(t, err, "signature")
	})
	t.Run("alg none", func(t *testing.T) {
		none := jwtB64([]byte(`{"alg":"none"}`)) + "." + parts[1] + "."
		_, err := VerifyIdToken(none, jwtOpts())
		jwtRefused(t, err, "alg")
	})
	t.Run("HS256", func(t *testing.T) {
		hs := jwtB64([]byte(`{"alg":"HS256","kid":"r1"}`))
		_, err := VerifyIdToken(hs+"."+parts[1]+"."+parts[2], jwtOpts())
		jwtRefused(t, err, "alg")
	})
	t.Run("an alg off the list", func(t *testing.T) {
		o := jwtOpts()
		o.Algs = []string{"ES256"}
		_, err := VerifyIdToken(good, o)
		jwtRefused(t, err, "alg")
	})
}

func TestKeys(t *testing.T) {
	t.Run("an unknown kid fetches the set once more, then gives up", func(t *testing.T) {
		tok := jwtSign(t, "RS256", "rotated", jwtBase(), jwtRSAPriv)
		asked := 0
		o := jwtOpts()
		o.Refetch = func() (core.Obj, error) { asked++; return jwtJWKS, nil }
		_, err := VerifyIdToken(tok, o)
		jwtRefused(t, err, "no-key")
		if asked != 1 {
			t.Fatalf("refetch called %d times", asked)
		}
	})
	t.Run("a rotated key set is enough", func(t *testing.T) {
		tok := jwtSign(t, "RS256", "rotated", jwtBase(), jwtRSAPriv)
		o := jwtOpts()
		o.Refetch = func() (core.Obj, error) {
			return core.Obj{"keys": core.Arr{jwtRSAJWK(&jwtRSAPriv.PublicKey, "rotated", "RS256")}}, nil
		}
		if _, err := VerifyIdToken(tok, o); err != nil {
			t.Fatalf("a rotated key was refused: %v", err)
		}
	})
	t.Run("an RSA key under 2048 bits is not trusted", func(t *testing.T) {
		weak := jwtMustRSA(1024)
		o := jwtOpts()
		o.Jwks = core.Obj{"keys": core.Arr{jwtRSAJWK(&weak.PublicKey, "w", "RS256")}}
		_, err := VerifyIdToken(jwtSign(t, "RS256", "w", jwtBase(), weak), o)
		jwtRefused(t, err, "no-key")
	})
}

func TestClaimChecks(t *testing.T) {
	sign := func(c core.Obj) string { return jwtSign(t, "RS256", "r1", c, jwtRSAPriv) }
	claims := func(over core.Obj) core.Obj {
		c := jwtBase()
		for k, v := range over {
			c[k] = v
		}
		return c
	}
	refuse := func(over core.Obj, o VerifyOptions, want string) {
		t.Helper()
		_, err := VerifyIdToken(sign(claims(over)), o)
		jwtRefused(t, err, want)
	}
	pass := func(over core.Obj, o VerifyOptions, why string) {
		t.Helper()
		if _, err := VerifyIdToken(sign(claims(over)), o); err != nil {
			t.Fatalf("%s: %v", why, err)
		}
	}

	refuse(core.Obj{"iss": jwtTestIss + "/"}, jwtOpts(), "issuer")
	refuse(core.Obj{"aud": "other"}, jwtOpts(), "audience")
	refuse(core.Obj{"aud": []any{"og", "other"}}, jwtOpts(), "audience")
	pass(core.Obj{"aud": []any{"og", "other"}, "azp": "og"}, jwtOpts(), "a second audience with azp")
	refuse(core.Obj{"azp": "other"}, jwtOpts(), "audience")
	refuse(core.Obj{"exp": float64(jwtT0 - 120)}, jwtOpts(), "expired")
	pass(core.Obj{"exp": float64(jwtT0 - 30)}, jwtOpts(), "within the clock skew")
	refuse(core.Obj{"exp": nil}, jwtOpts(), "expired")
	refuse(core.Obj{"iat": float64(jwtT0 + 600)}, jwtOpts(), "expired")
	refuse(core.Obj{"nbf": float64(jwtT0 + 600)}, jwtOpts(), "expired")
	refuse(core.Obj{"nonce": "n-2"}, jwtOpts(), "nonce")
	refuse(core.Obj{"nonce": nil}, jwtOpts(), "nonce")
	refuse(nil, func() VerifyOptions { o := jwtOpts(); o.Nonce = ""; return o }(), "nonce")
	refuse(core.Obj{"sub": ""}, jwtOpts(), "malformed")

	t.Run("max age", func(t *testing.T) {
		maxAge := float64(300)
		o := jwtOpts()
		o.MaxAgeSec = &maxAge
		_, err := VerifyIdToken(sign(claims(core.Obj{"auth_time": float64(jwtT0 - 3600)})), o)
		jwtRefused(t, err, "stale")
	})
}

func TestMalformedTokens(t *testing.T) {
	refuse := func(tok string) {
		t.Helper()
		_, err := VerifyIdToken(tok, jwtOpts())
		jwtRefused(t, err, "malformed")
	}
	refuse("a.b")
	refuse("not json.x.y")
	refuse(strings.Repeat("x", 20000))
	crit := jwtB64([]byte(`{"alg":"RS256","kid":"r1","crit":["exp"]}`)) + ".e30."
	refuse(crit)

	_, claims, _, err := DecodeJwt(jwtSign(t, "RS256", "r1", jwtBase(), jwtRSAPriv))
	if err != nil {
		t.Fatal(err)
	}
	if core.Str(claims, "sub") != "abc" {
		t.Fatalf("sub = %q", core.Str(claims, "sub"))
	}
}

func TestAllowedAlgs(t *testing.T) {
	if got := AllowedAlgs(nil); len(got) != 1 || got[0] != "RS256" {
		t.Fatalf("allowedAlgs(undefined) = %v", got)
	}
	got := AllowedAlgs(core.Arr{"HS256", "none", "ES256", "RS256"})
	if len(got) != 2 || got[0] != "ES256" || got[1] != "RS256" {
		t.Fatalf("allowedAlgs = %v", got)
	}
}
