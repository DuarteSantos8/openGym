// The WebAuthn half of the account rules (server.js passkeyStepUp and newPasskey). The routes
// that begin a ceremony hand the resulting options to the client; the verification itself, and
// the db.creds row a new passkey becomes, live here because the password and e-mail rules ask
// for the same proof.

package platform

import (
	"encoding/base64"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"go.laravel.com/web"

	"app/core"
	"app/passkeys"
)

// webAuthnUser is the account as go-webauthn wants it: the profile id as the user handle, and
// the credential records a ceremony may use.
type webAuthnUser struct {
	id    []byte
	name  string
	creds []webauthn.Credential
}

func (u *webAuthnUser) WebAuthnID() []byte                         { return u.id }
func (u *webAuthnUser) WebAuthnName() string                       { return u.name }
func (u *webAuthnUser) WebAuthnDisplayName() string                { return u.name }
func (u *webAuthnUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

// WebAuthnClient is the relying party, from ORIGIN and RP_ID. A profile made at another address
// then fails verification, which is the point.
func WebAuthnClient() (*webauthn.WebAuthn, error) {
	return webauthn.New(&webauthn.Config{RPID: core.RPID, RPDisplayName: core.RPName, RPOrigins: []string{core.Origin}})
}

// credRecord is one db.creds row of this profile, or nil.
func credRecord(user core.Obj, id string) core.Obj {
	for _, c := range core.Records(core.Table("creds")) {
		if core.Str(c, "id") == id && core.Str(c, "userId") == core.Str(user, "id") {
			return c
		}
	}
	return nil
}

// PasskeyStepUp is a passkey assertion made just now by the signed-in account itself: how someone
// who has no password yet proves it is them before setting one. A session alone is not enough for
// that: it may be a cookie someone walked off with. Same ceremony as /api/login/verify, and the
// credential has to belong to this account. On success it records the counter and last use on the
// db.creds row (the route saves).
func PasskeyStepUp(user, body core.Obj) bool {
	c := TakeChallenge(core.Str(body, "cid"))
	raw := core.Sub(body, "credential")
	if c == nil || core.Str(c, "kind") != "login" || raw == nil {
		return false
	}
	cred := credRecord(user, core.Str(raw, "id"))
	if cred == nil {
		return false
	}
	id, err := base64.RawURLEncoding.DecodeString(core.Str(cred, "id"))
	if err != nil {
		return false
	}
	publicKey, err := base64.RawURLEncoding.DecodeString(core.Str(cred, "publicKey"))
	if err != nil {
		return false
	}
	data, err := core.Marshal(raw)
	if err != nil {
		return false
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(data)
	if err != nil {
		return false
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
	w, err := WebAuthnClient()
	if err != nil {
		return false
	}
	session := webauthn.SessionData{
		Challenge:        core.Str(c, "challenge"),
		UserID:           []byte(core.Str(user, "id")),
		RelyingPartyID:   core.RPID,
		Origin:           core.Origin,
		UserVerification: protocol.VerificationDiscouraged,
	}
	updated, err := w.ValidateLogin(&webAuthnUser{id: []byte(core.Str(user, "id")), name: core.Str(user, "name"),
		creds: []webauthn.Credential{stored}}, session, parsed)
	if err != nil || updated == nil {
		return false
	}
	cred["counter"] = float64(updated.Authenticator.SignCount)
	cred["lastUsed"] = core.ISO(core.NowMs())
	return true
}

// NewPasskey is the second half of either registration ceremony: the new db.creds row (not yet
// added), or nil once the refusal has been answered and audited as ev. res carries that answer.
func NewPasskey(r *web.Request, c, body core.Obj, ev string, user core.Obj) (cred core.Obj, res *web.Response) {
	fail := func(e error) (core.Obj, *web.Response) {
		// e's message can echo attacker-supplied response fields, so only passkeys.VerifyError's
		// curated sentence and the reason code are kept.
		Audit(r, ev, core.Obj{"ok": false, "user": user, "msg": "verify-error"})
		return nil, core.JSON(400, VerifyAnswer(e))
	}
	raw := core.Sub(body, "credential")
	data, err := core.Marshal(body["credential"])
	if err != nil {
		return fail(err)
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(data)
	if err != nil {
		return fail(err)
	}
	w, err := WebAuthnClient()
	if err != nil {
		return fail(err)
	}
	session := webauthn.SessionData{
		Challenge:        core.Str(c, "challenge"),
		UserID:           []byte(core.Str(user, "id")),
		RelyingPartyID:   core.RPID,
		Origin:           core.Origin,
		UserVerification: protocol.VerificationDiscouraged,
		// The algorithms SimpleWebAuthn's generateRegistrationOptions offers by default; the
		// ceremony must not accept one the client was never offered.
		CredParams: webauthn.CredentialParametersRecommendedL3(),
	}
	made, err := w.CreateCredential(&webAuthnUser{id: []byte(core.Str(user, "id")), name: core.Str(user, "name")}, session, parsed)
	if err != nil {
		return fail(err)
	}
	cred = core.Obj{
		"id":        base64.RawURLEncoding.EncodeToString(made.ID),
		"publicKey": base64.RawURLEncoding.EncodeToString(made.PublicKey),
		"counter":   float64(made.Authenticator.SignCount),
	}
	// transports is whatever the client reported; missing fields are left out, as JSON.stringify
	// drops undefined ones.
	if inner := core.Sub(raw, "response"); inner != nil {
		if v, ok := inner["transports"]; ok && v != nil {
			cred["transports"] = v
		}
	}
	if v, ok := body["name"]; ok && v != nil {
		cred["name"] = v
	}
	return cred, nil
}

// VerifyAnswer is a verification error as the answer's body: a passkey made at an address that is
// not ORIGIN/RP_ID gets the same `code` as the origin check's 403, so the app explains both alike.
func VerifyAnswer(e error) core.Obj {
	out := core.Obj{"error": passkeys.VerifyError(e, core.RPID, core.Origin)}
	if passkeys.IsMisconfigured(e) {
		out["code"] = "origin-mismatch"
		out["expected"] = core.Origin
	}
	return out
}
