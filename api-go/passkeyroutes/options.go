// The options a passkey ceremony starts with, and the two verification halves server.js does not
// share through platform: sign-up (no profile row yet) and passkey sign-in (whose failure has to
// answer with the verification error itself).
//
// The shapes are @simplewebauthn/server's generateRegistrationOptions and
// generateAuthenticationOptions, field for field, because frontend/src/lib/api.js converts them
// straight into navigator.credentials.create/get arguments.

package passkeyroutes

import (
	"crypto/rand"
	"encoding/base64"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"app/core"
	"app/passkeys"
	"app/platform"
)

// account is the profile as go-webauthn wants it: its id as the user handle, and the credential
// records a ceremony may use.
type account struct {
	id    []byte
	name  string
	creds []webauthn.Credential
}

func (u *account) WebAuthnID() []byte                         { return u.id }
func (u *account) WebAuthnName() string                       { return u.name }
func (u *account) WebAuthnDisplayName() string                { return u.name }
func (u *account) WebAuthnCredentials() []webauthn.Credential { return u.creds }

// creationOptions is generateRegistrationOptions with the arguments server.js passes: the
// profile's id as the user handle, and the passkeys it already has excluded.
//
// credProps is the one field left out on purpose: platform's verification asks go-webauthn to
// reject an extension output nobody requested, and a browser offered credProps returns it, so
// asking for it would fail every registration made in a real browser.
func creationOptions(uid, name string, exclude []core.Obj) core.Obj {
	params := core.Arr{}
	for _, alg := range []float64{-8, -7, -257} { // simplewebauthn's defaultSupportedAlgorithmIDs
		params = append(params, core.Obj{"alg": alg, "type": "public-key"})
	}
	ex := core.Arr{}
	for _, c := range exclude {
		ex = append(ex, core.Obj{
			"id":         c["id"],
			"type":       "public-key",
			"transports": passkeys.TransportsOf(c["transports"]),
		})
	}
	return core.Obj{
		"challenge":          newChallenge(),
		"rp":                 core.Obj{"name": core.RPName, "id": core.RPID},
		"user":               core.Obj{"id": b64([]byte(uid)), "name": name, "displayName": name},
		"pubKeyCredParams":   params,
		"timeout":            float64(60000),
		"attestation":        "none",
		"excludeCredentials": ex,
		"authenticatorSelection": core.Obj{
			"residentKey": "required", "requireResidentKey": true, "userVerification": "preferred",
		},
	}
}

// authenticationOptions is generateAuthenticationOptions({ rpID, userVerification: 'preferred',
// allowCredentials: [] }): discoverable, so the browser asks which passkey to use.
func authenticationOptions() core.Obj {
	return core.Obj{
		"rpId":             core.RPID,
		"challenge":        newChallenge(),
		"allowCredentials": core.Arr{},
		"timeout":          float64(60000),
		"userVerification": "preferred",
	}
}

// newChallenge is generateChallenge: 32 random bytes, base64url.
func newChallenge() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err) // crypto/rand does not fail; a challenge that is not random must not be used
	}
	return b64(b)
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

// randToken is crypto.randomBytes(n).toString('base64url'): the user handle a sign-up starts with.
func randToken(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b64(b)
}

// verifyRegistration is newPasskey's half for sign-up, which has no profile row yet and audits the
// name rather than a user (server.js register/verify builds its own db.creds row). The returned
// row holds id, publicKey, counter and the transports the client reported.
func verifyRegistration(uid, challenge string, body core.Obj) (core.Obj, error) {
	data, err := core.Marshal(body["credential"])
	if err != nil {
		return nil, err
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(data)
	if err != nil {
		return nil, err
	}
	w, err := platform.WebAuthnClient()
	if err != nil {
		return nil, err
	}
	made, err := w.CreateCredential(&account{id: []byte(uid)}, webauthn.SessionData{
		Challenge:        challenge,
		UserID:           []byte(uid),
		RelyingPartyID:   core.RPID,
		Origin:           core.Origin,
		UserVerification: protocol.VerificationDiscouraged,
		// The algorithms creationOptions offers; the ceremony must not accept one the client was
		// never offered.
		CredParams: webauthn.CredentialParametersRecommendedL3(),
	}, parsed)
	if err != nil {
		return nil, err
	}
	transports := passkeys.TransportsOf(core.Sub(core.Sub(body, "credential"), "response")["transports"])
	return core.Obj{
		"id":         b64(made.ID),
		"publicKey":  b64(made.PublicKey),
		"counter":    float64(made.Authenticator.SignCount),
		"transports": transports,
	}, nil
}

// verifyAssertion is verifyAuthenticationResponse for one stored db.creds row: the same ceremony
// platform.PasskeyStepUp runs, but the error comes back, because a sign-in has to answer
// verifyAnswer with it (a passkey made at another address has to say so).
func verifyAssertion(cred core.Obj, uid string, c, body core.Obj) (*webauthn.Credential, error) {
	id, err := base64.RawURLEncoding.DecodeString(core.Str(cred, "id"))
	if err != nil {
		return nil, err
	}
	publicKey, err := base64.RawURLEncoding.DecodeString(core.Str(cred, "publicKey"))
	if err != nil {
		return nil, err
	}
	data, err := core.Marshal(body["credential"])
	if err != nil {
		return nil, err
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(data)
	if err != nil {
		return nil, err
	}
	stored := webauthn.Credential{
		ID:            id,
		PublicKey:     publicKey,
		Authenticator: webauthn.Authenticator{SignCount: uint32(core.Num(cred, "counter"))},
		// A db.creds row made by the Node server kept no backup flags, and SimpleWebAuthn had no
		// policy on them; taking the credential's own is what keeps a synced passkey working.
		// shortcut: stored flags, once the passkey ceremony packages save them.
		Flags: webauthn.CredentialFlags{BackupEligible: parsed.Response.AuthenticatorData.Flags.HasBackupEligible()},
	}
	w, err := platform.WebAuthnClient()
	if err != nil {
		return nil, err
	}
	return w.ValidateLogin(&account{id: []byte(uid), creds: []webauthn.Credential{stored}}, webauthn.SessionData{
		Challenge:        core.Str(c, "challenge"),
		UserID:           []byte(uid),
		RelyingPartyID:   core.RPID,
		Origin:           core.Origin,
		UserVerification: protocol.VerificationDiscouraged,
	}, parsed)
}
