//go:build tools

// Package deps pins the libraries the port may use, so go.mod keeps them before any package
// imports them. Agents porting a module use these and the standard library; nothing else.
package deps

import (
	_ "github.com/SherClockHolmes/webpush-go"
	_ "github.com/anthropics/anthropic-sdk-go"
	_ "github.com/go-webauthn/webauthn/webauthn"
	_ "golang.org/x/crypto/scrypt"
	_ "golang.org/x/text/unicode/norm"
)
