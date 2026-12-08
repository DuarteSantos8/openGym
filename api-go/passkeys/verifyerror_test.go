package passkeys

import (
	"errors"
	"strings"
	"testing"

	"github.com/go-webauthn/webauthn/protocol"
)

const (
	rpID   = "gym.example.com"
	origin = "https://gym.example.com"
)

// what go-webauthn returns when the client data names another origin.
func originMismatch() error {
	return (&protocol.Error{Type: "verification_error", Details: "Error validating origin"}).
		WithInfo("Expected Values: [" + origin + "], Received: https://wrong.test")
}

// what go-webauthn returns when the authenticator data was made for another RP ID.
func rpIDMismatch() error {
	return protocol.ErrVerification.WithInfo("RP Hash mismatch. Expected " +
		"dKbqkhPJnC90siSSsyDPQCYqlMGpUKA5fyklC2CEHvA and Received aaaa")
}

func TestVerifyErrorNamesConfiguredValuesOnRPIDMismatch(t *testing.T) {
	out := VerifyError(rpIDMismatch(), rpID, origin)
	for _, want := range []string{"RP_ID=gym.example.com", "ORIGIN=https://gym.example.com", "SELF_HOSTING.md"} {
		if !strings.Contains(out, want) {
			t.Fatalf("%q does not mention %q", out, want)
		}
	}
}

func TestVerifyErrorDoesTheSameForOriginMismatch(t *testing.T) {
	for _, e := range []error{
		originMismatch(),
		errors.New("Unexpected authentication response origin"),
		errors.New("Unexpected registration response origin"),
	} {
		if out := VerifyError(e, rpID, origin); !strings.Contains(out, "must match the address you opened") {
			t.Fatalf("%q is not the misconfiguration sentence", out)
		}
	}
}

func TestVerifyErrorLeavesUnrelatedFailuresAlone(t *testing.T) {
	got := VerifyError(errors.New("Signature verification failed"), rpID, origin)
	if got != "verification failed: Signature verification failed" {
		t.Fatalf("got %q", got)
	}
}

func TestVerifyErrorSurvivesMissingOrEmptyError(t *testing.T) {
	if got := VerifyError(nil, rpID, origin); got != "verification failed: verification failed" {
		t.Fatalf("got %q", got)
	}
	if got := VerifyError(errors.New(""), rpID, origin); got != "verification failed: verification failed" {
		t.Fatalf("got %q", got)
	}
}

func TestOriginHintNamesTheSettingForAnotherAddress(t *testing.T) {
	line := OriginHint("POST /api/data", "http://10.11.0.4:3030", "http://localhost:8080", "")
	want := `refused cross-origin POST /api/data: origin="http://10.11.0.4:3030" expected=http://localhost:8080`
	if !strings.HasPrefix(line, want) {
		t.Fatalf("got %q", line)
	}
	if !strings.Contains(line, "set ORIGIN=http://10.11.0.4:3030 and RP_ID=10.11.0.4 on the api service") {
		t.Fatalf("got %q", line)
	}
}

func TestOriginHintDoesNotSendAnotherSiteToChangeOrigin(t *testing.T) {
	line := OriginHint("POST /api/data", "https://evil.test", "https://gym.test", "cross-site")
	if strings.Contains(line, "set ORIGIN") {
		t.Fatalf("got %q", line)
	}
	if !strings.Contains(line, `sec-fetch-site="cross-site"`) {
		t.Fatalf("got %q", line)
	}
}

func TestOriginHintCannotAddALineOrASuggestion(t *testing.T) {
	line := OriginHint("POST /api/data", "http://a\nrefused cross-origin fake", "https://gym.test", "")
	if n := len(strings.Split(line, "\n")); n != 1 {
		t.Fatalf("line has %d lines: %q", n, line)
	}
	if strings.Contains(line, "set ORIGIN") {
		t.Fatalf("got %q", line)
	}
	if got := OriginHint("POST /api/data", "", "https://gym.test", ""); !strings.Contains(got, "origin=(none)") {
		t.Fatalf("got %q", got)
	}
	if got := OriginHint("POST /api/data", "null", "https://gym.test", ""); strings.Contains(got, "set ORIGIN") {
		t.Fatalf("got %q", got)
	}
}

func TestIsMisconfiguredTellsMismatchesApart(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{"simplewebauthn rp id", errors.New("Unexpected RP ID hash"), true},
		{"go-webauthn rp id", rpIDMismatch(), true},
		{"go-webauthn origin", originMismatch(), true},
		{"signature", errors.New("Signature verification failed"), false},
		{"missing", nil, false},
	}
	for _, c := range cases {
		if got := IsMisconfigured(c.err); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
