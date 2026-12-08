// Package oidc is sign-in through an external identity provider (OIDC).
//
// jwt.go is the ID token check, written out with the standard library rather than a JWT
// package, so every rule that decides who gets in is right here and has a test beside it
// (jwt_test.go). A token passes only with a signature from the provider's key set, an algorithm
// on the allowlist, and the claims OIDC Core 3.1.3.7 asks for: iss, aud (and azp), exp, iat,
// nonce and sub. Anything else is an *OidcError with a short Code.
package oidc

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"reflect"
	"strings"

	"app/core"
)

// OidcError is a refusal with a short Code the routes word for the person ('nonce', 'expired',
// 'signature', ...). Message is the human text and defaults to the code.
type OidcError struct {
	Code    string
	Message string
}

func (e *OidcError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return e.Code
}

func oidcRefuse(code, message string) *OidcError { return &OidcError{Code: code, Message: message} }

// jwtAlg is what an algorithm needs from a key and how it signs.
type jwtAlg struct {
	Kty  string
	Hash crypto.Hash
	Pss  bool
	Crv  string
}

// What we can verify. HS* is left out on purpose: it would make the client secret a signing key,
// and "none" is never a signature at all.
var jwtAlgs = map[string]jwtAlg{
	"RS256": {Kty: "RSA", Hash: crypto.SHA256},
	"RS384": {Kty: "RSA", Hash: crypto.SHA384},
	"RS512": {Kty: "RSA", Hash: crypto.SHA512},
	"PS256": {Kty: "RSA", Hash: crypto.SHA256, Pss: true},
	"PS384": {Kty: "RSA", Hash: crypto.SHA384, Pss: true},
	"PS512": {Kty: "RSA", Hash: crypto.SHA512, Pss: true},
	"ES256": {Kty: "EC", Hash: crypto.SHA256, Crv: "P-256"},
	"ES384": {Kty: "EC", Hash: crypto.SHA384, Crv: "P-384"},
	"ES512": {Kty: "EC", Hash: crypto.SHA512, Crv: "P-521"},
	"EdDSA": {Kty: "OKP"},
}

// SupportedAlgs are the algorithms we can verify, in the order the JS lists them.
var SupportedAlgs = []string{"RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"}

// AllowedAlgs is the algorithms we accept from this provider: what it says it signs with, cut
// down to what we support. A provider that says nothing signs with RS256 (OIDC Discovery 3).
// advertised is the discovery document's id_token_signing_alg_values_supported.
func AllowedAlgs(advertised any) []string {
	list, _ := advertised.(core.Arr)
	if len(list) == 0 {
		list = core.Arr{"RS256"}
	}
	out := []string{}
	for _, a := range list {
		s, ok := a.(string)
		if !ok {
			continue
		}
		if _, known := jwtAlgs[s]; known {
			out = append(out, s)
		}
	}
	return out
}

// DecodeJwt is the header and claims without any checking, for the parts that need to look
// before verifying.
func DecodeJwt(token string) (header, claims core.Obj, parts []string, err error) {
	if len(token) > 16384 {
		return nil, nil, nil, oidcRefuse("malformed", "no token")
	}
	parts = strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, nil, nil, oidcRefuse("malformed", "not a compact JWS")
	}
	for _, p := range parts {
		if !jwtPart(p) {
			return nil, nil, nil, oidcRefuse("malformed", "not a compact JWS")
		}
	}
	if header, err = jwtB64JSON(parts[0], "header"); err != nil {
		return nil, nil, nil, err
	}
	if claims, err = jwtB64JSON(parts[1], "payload"); err != nil {
		return nil, nil, nil, err
	}
	return header, claims, parts, nil
}

// jwtPart is /^[A-Za-z0-9_-]*$/, the base64url alphabet the JS accepts.
func jwtPart(p string) bool {
	for i := 0; i < len(p); i++ {
		c := p[i]
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func jwtB64JSON(part, what string) (core.Obj, error) {
	bad := oidcRefuse("malformed", "the "+what+" is not JSON")
	raw, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		return nil, bad
	}
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		return nil, bad
	}
	o, ok := v.(core.Obj)
	if !ok {
		return nil, bad
	}
	return o, nil
}

// PickKey is the JWK the header points at. A kid must match one key; without a kid there has to
// be exactly one key of the right type, so we never try keys until one happens to fit.
func PickKey(jwks core.Obj, header core.Obj) core.Obj {
	alg := core.Str(header, "alg")
	spec, known := jwtAlgs[alg]
	if !known {
		return nil
	}
	var keys []core.Obj
	for _, k := range core.Records(jwks["keys"]) {
		if core.Str(k, "kty") != spec.Kty {
			continue
		}
		if use := k["use"]; core.Truthy(use) && use != "sig" {
			continue
		}
		if kalg := k["alg"]; core.Truthy(kalg) && kalg != alg {
			continue
		}
		if spec.Crv != "" && core.Str(k, "crv") != spec.Crv {
			continue
		}
		keys = append(keys, k)
	}
	if kid, has := header["kid"]; has {
		for _, k := range keys {
			if kk, ok := k["kid"]; ok && reflect.DeepEqual(kk, kid) {
				return k
			}
		}
		return nil
	}
	if len(keys) == 1 {
		return keys[0]
	}
	return nil
}

// VerifySignature checks the compact token's signature against one JWK. An RSA key under 2048
// bits is not trusted even when it signs.
func VerifySignature(parts []string, header, jwk core.Obj) error {
	spec, known := jwtAlgs[core.Str(header, "alg")]
	if !known {
		return oidcRefuse("signature", "the signature does not verify")
	}
	key, err := jwtPublicKey(jwk, spec)
	if err != nil {
		return err
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return oidcRefuse("signature", "the signature does not verify")
	}
	if !jwtVerifyWith(key, spec, []byte(parts[0]+"."+parts[1]), sig) {
		return oidcRefuse("signature", "the signature does not verify")
	}
	return nil
}

// jwtPublicKey builds the verification key from its JWK. The refusals carry the code the JS
// gives them: a key that does not load is 'no-key', a key of the wrong kind 'signature'.
func jwtPublicKey(jwk core.Obj, spec jwtAlg) (any, error) {
	switch spec.Kty {
	case "RSA":
		n, nok := jwtB64Int(jwk, "n")
		e, eok := jwtB64Int(jwk, "e")
		if !nok || !eok || !e.IsInt64() || e.Int64() < 1 || e.Int64() > (1<<31)-1 {
			return nil, oidcRefuse("no-key", "the provider key does not load")
		}
		if n.BitLen() < 2048 {
			return nil, oidcRefuse("no-key", "the provider key is too short")
		}
		return &rsa.PublicKey{N: n, E: int(e.Int64())}, nil
	case "EC":
		curve := jwtCurve(spec.Crv)
		x, xok := jwtB64Int(jwk, "x")
		y, yok := jwtB64Int(jwk, "y")
		if curve == nil || !xok || !yok || !curve.IsOnCurve(x, y) {
			return nil, oidcRefuse("no-key", "the provider key does not load")
		}
		return &ecdsa.PublicKey{Curve: curve, X: x, Y: y}, nil
	case "OKP":
		switch core.Str(jwk, "crv") {
		case "Ed25519":
			raw, err := base64.RawURLEncoding.DecodeString(core.Str(jwk, "x"))
			if err != nil || len(raw) != ed25519.PublicKeySize {
				return nil, oidcRefuse("no-key", "the provider key does not load")
			}
			return ed25519.PublicKey(raw), nil
		case "":
			return nil, oidcRefuse("no-key", "the provider key does not load")
		default:
			// Node loads another OKP curve (X25519) and then cannot verify with it.
			return nil, oidcRefuse("signature", "the signature does not verify")
		}
	}
	return nil, oidcRefuse("no-key", "the provider key does not load")
}

func jwtB64Int(j core.Obj, k string) (*big.Int, bool) {
	b, err := base64.RawURLEncoding.DecodeString(core.Str(j, k))
	if err != nil || len(b) == 0 {
		return nil, false
	}
	return new(big.Int).SetBytes(b), true
}

func jwtCurve(crv string) elliptic.Curve {
	switch crv {
	case "P-256":
		return elliptic.P256()
	case "P-384":
		return elliptic.P384()
	case "P-521":
		return elliptic.P521()
	}
	return nil
}

func jwtDigest(h crypto.Hash, data []byte) []byte {
	switch h {
	case crypto.SHA384:
		sum := sha512.Sum384(data)
		return sum[:]
	case crypto.SHA512:
		sum := sha512.Sum512(data)
		return sum[:]
	}
	sum := sha256.Sum256(data)
	return sum[:]
}

// jwtVerifyWith verifies like node:crypto does: PKCS#1 v1.5 or PSS for RSA, P1363 for EC, and a
// bare Ed25519 check for EdDSA.
func jwtVerifyWith(pub any, spec jwtAlg, data, sig []byte) bool {
	switch k := pub.(type) {
	case *rsa.PublicKey:
		digest := jwtDigest(spec.Hash, data)
		if spec.Pss {
			return rsa.VerifyPSS(k, spec.Hash, digest, sig, &rsa.PSSOptions{SaltLength: rsa.PSSSaltLengthEqualsHash, Hash: spec.Hash}) == nil
		}
		return rsa.VerifyPKCS1v15(k, spec.Hash, digest, sig) == nil
	case *ecdsa.PublicKey:
		digest := jwtDigest(spec.Hash, data)
		size := (k.Curve.Params().BitSize + 7) / 8
		if len(sig) != 2*size {
			return false
		}
		r := new(big.Int).SetBytes(sig[:size])
		s := new(big.Int).SetBytes(sig[size:])
		return ecdsa.Verify(k, digest, r, s)
	case ed25519.PublicKey:
		return ed25519.Verify(k, data, sig)
	}
	return false
}

func jwtSameText(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// VerifyOptions is what VerifyIdToken checks against. Jwks is the provider's key set; Refetch is
// called once when no key matches (keys rotate). Issuer is the discovered issuer exactly; Nonce
// the one this sign-in sent. Now is Date.now() in milliseconds (0 means now), SkewSec the clock
// allowance (0 means 60), and MaxAgeSec nil when there is no freshness demand.
type VerifyOptions struct {
	Jwks      core.Obj
	Refetch   func() (core.Obj, error)
	Issuer    string
	ClientId  string
	Nonce     string
	Algs      []string
	Now       float64
	SkewSec   float64
	MaxAgeSec *float64
}

// VerifyIdToken verifies an ID token and returns its claims.
func VerifyIdToken(token string, o VerifyOptions) (core.Obj, error) {
	header, claims, parts, err := DecodeJwt(token)
	if err != nil {
		return nil, err
	}
	if _, has := header["crit"]; has {
		return nil, oidcRefuse("malformed", "critical header parameters are not supported")
	}
	alg := core.Str(header, "alg")
	allowed := false
	if _, known := jwtAlgs[alg]; known {
		algs := o.Algs
		if algs == nil {
			algs = []string{"RS256"}
		}
		for _, a := range algs {
			if a == alg {
				allowed = true
				break
			}
		}
	}
	if !allowed {
		return nil, oidcRefuse("alg", "that signing algorithm is not allowed")
	}
	jwk := PickKey(o.Jwks, header)
	if jwk == nil && o.Refetch != nil {
		set, err := o.Refetch()
		if err != nil {
			return nil, err
		}
		jwk = PickKey(set, header)
	}
	if jwk == nil {
		return nil, oidcRefuse("no-key", "no provider key matches the token")
	}
	if err := VerifySignature(parts, header, jwk); err != nil {
		return nil, err
	}

	now := o.Now
	if now == 0 {
		now = core.NowMs()
	}
	skew := o.SkewSec
	if skew == 0 {
		skew = 60
	}
	t := now / 1000
	if iss, ok := claims["iss"].(string); !ok || iss != o.Issuer {
		return nil, oidcRefuse("issuer", "the token is from another issuer")
	}
	var aud []any
	switch a := claims["aud"].(type) {
	case string:
		aud = []any{a}
	case core.Arr:
		aud = a
	}
	found := false
	for _, v := range aud {
		if s, ok := v.(string); ok && s == o.ClientId {
			found = true
			break
		}
	}
	if !found {
		return nil, oidcRefuse("audience", "the token is for another client")
	}
	if azp, hasAzp := claims["azp"]; len(aud) > 1 || hasAzp {
		if s, ok := azp.(string); !ok || s != o.ClientId {
			return nil, oidcRefuse("audience", "the token was issued to another party")
		}
	}
	exp, ok := claims["exp"].(float64)
	if !ok || t > exp+skew {
		return nil, oidcRefuse("expired", "the token has expired")
	}
	iat, ok := claims["iat"].(float64)
	if !ok || iat > t+skew {
		return nil, oidcRefuse("expired", "the token is from the future")
	}
	if nbf, has := claims["nbf"]; has {
		n, ok := nbf.(float64)
		if !ok || n > t+skew {
			return nil, oidcRefuse("expired", "the token is not valid yet")
		}
	}
	if nonce, ok := claims["nonce"].(string); !ok || o.Nonce == "" || !jwtSameText(nonce, o.Nonce) {
		return nil, oidcRefuse("nonce", "the nonce does not match")
	}
	sub, ok := claims["sub"].(string)
	if !ok || sub == "" || core.JSLen(sub) > 255 {
		return nil, oidcRefuse("malformed", "the token names nobody")
	}
	if o.MaxAgeSec != nil {
		if at, ok := claims["auth_time"].(float64); ok && t-at > *o.MaxAgeSec+skew {
			return nil, oidcRefuse("stale", "the provider did not ask again")
		}
	}
	return claims, nil
}
