package password

import (
	"errors"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"app/core"
)

// Hashes made by api/password.js on Node 26 (crypto.scryptSync with the module's params), so the
// stored format and the parameters are checked byte for byte in both directions: these verify
// here, and TestHashVerifiesInNode checks one of ours over there.
const (
	nodeHash       = "$scrypt$v=1$ln=15,r=8,p=1$qriCQ6py4hLXwlEg6xbiqA==$VWd4PiqARdc8pAiJdIBwyDIAGEk2m0SuK5Ca7gwyiAI="                                             // "correct horse battery"
	nodeHashOther  = "$scrypt$v=1$ln=14,r=8,p=1$q9XysOPajKFnfwuxDtHU4g==$SEfZP8fUZ3SAJB32mvV4URllYwsldRMrmsoJzRaO0V2pMCKocx91Xs7u1A69TEZ729AtjAsiVvzGgiPbn1/pGg==" // "correct horse battery", 64-byte key
	nodeHashAccent = "$scrypt$v=1$ln=15,r=8,p=1$ieiowwVxEbJ9GvtbVlFt7A==$KtUUBh8BiiQUkCFOapS58YId67Hntf67hgdG4MRJpzI="                                             // "café au lait, bitte", composed
)

var hashRe = regexp.MustCompile(`^\$scrypt\$v=1\$ln=15,r=8,p=1\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$`)

func TestHashFormatAndVerify(t *testing.T) {
	a, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	b, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if !hashRe.MatchString(a) {
		t.Fatalf("not a versioned scrypt string: %q", a)
	}
	if a == b {
		t.Fatal("a fresh salt every time")
	}
	for _, c := range []struct {
		pw   string
		want bool
	}{{"correct horse battery", true}, {"correct horse batterY", false}} {
		got, err := VerifyPassword(c.pw, a)
		if err != nil {
			t.Fatal(err)
		}
		if got != c.want {
			t.Fatalf("VerifyPassword(%q) = %v", c.pw, got)
		}
	}
	if NeedsRehash(a) {
		t.Fatal("current parameters should not ask for a rehash")
	}
	if !NeedsRehash(strings.Replace(a, "ln=15", "ln=14", 1)) {
		t.Fatal("other parameters should ask for a rehash")
	}
	if ok, err := VerifyPassword("correct horse battery", nodeHash); err != nil || !ok {
		t.Fatalf("a Node hash did not verify: %v %v", ok, err)
	}
}

func TestOtherParamsAndKeyLength(t *testing.T) {
	if ok, err := VerifyPassword("correct horse battery", nodeHashOther); err != nil || !ok {
		t.Fatalf("a Node hash with another key length did not verify: %v %v", ok, err)
	}
	if ok, err := VerifyPassword("correct horse batter", nodeHashOther); err != nil || ok {
		t.Fatalf("a wrong password verified: %v %v", ok, err)
	}
	if !NeedsRehash(nodeHashOther) {
		t.Fatal("ln=14 should ask for a rehash")
	}
	// …but not one that would take a gigabyte to check.
	if ok, err := VerifyPassword("correct horse battery", strings.Replace(nodeHashOther, "ln=14", "ln=20", 1)); err != nil || ok {
		t.Fatalf("an out-of-bounds hash was accepted: %v %v", ok, err)
	}
}

func TestNormalization(t *testing.T) {
	// The same passphrase typed with a composed or a combining accent is the same.
	if ok, err := VerifyPassword("cafe\u0301 au lait, bitte", nodeHashAccent); err != nil || !ok {
		t.Fatalf("combining accent did not verify a Node hash: %v %v", ok, err)
	}
	h, err := HashPassword("café au lait, bitte")
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := VerifyPassword("cafe\u0301 au lait, bitte", h); err != nil || !ok {
		t.Fatalf("composed/composed did not match: %v %v", ok, err)
	}
}

func TestMalformedNeverVerifies(t *testing.T) {
	for _, stored := range []string{
		"", "plaintext", "$scrypt$v=1$ln=40,r=8,p=1$c2FsdHNhbHQ=$a2V5a2V5a2V5a2V5a2V5",
		"$scrypt$v=1$ln=15,r=8,p=1$c2FsdA==$a2V5a2V5a2V5a2V5a2V5", // salt too short
	} {
		ok, err := VerifyPassword("anything", stored)
		if err != nil {
			t.Fatal(err)
		}
		if ok {
			t.Fatalf("%q verified", stored)
		}
	}
}

func TestPolicy(t *testing.T) {
	cases := []struct {
		pw   any
		want string
	}{
		{"short", "too-short"},
		{12345678901, "too-short"}, // not a string
		{strings.Repeat("x", 257) + "yz", "too-long"},
		{strings.Repeat("correct horse battery staple ", 9)[:256], ""}, // 256 characters are fine
		{"Password123!", "too-common"},
		{"qwerty.2024!!", "too-common"},
		{"1234567890", "too-common"},
		{"aaaaaaaaaaaa", "too-common"},
		{"abababababab", "too-common"},
		{"ana.2024.2024", "too-common"},
		{"OpenGym2026!", "too-common"},
		{"correct horse battery", ""},
		{"日本語のパスワードです", ""},
		{"73920184652", ""},
		{"Ana likes deadlifts", ""},
	}
	for _, c := range cases {
		if got := PasswordProblem(c.pw, "Ana"); got != c.want {
			t.Errorf("PasswordProblem(%v) = %q, want %q", c.pw, got, c.want)
		}
	}
}

func TestNameKey(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"  Ana Lu ", "ana lu"},
		{"ＡＮＡ", "ana"},
		{"İlker", "i\u0307lker"},
		{"ΟΔΟΣ", "οδος"}, // final sigma, as JavaScript folds it
	} {
		if got := NameKey(c.in); got != c.want {
			t.Errorf("NameKey(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestEmail(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{"  Ana@Example.COM ", "ana@example.com"},
		{"ＡＮＡ@example.com", "ana@example.com"},
		{"ana@example", ""},
		{"ana@.example.com", ""},
		{"ana@@example.com", ""},
		{"a..b@example.com", ""},
		{"ana smith@example.com", ""},
		{"@" + strings.Repeat("x", 300) + ".com", ""},
	} {
		if got := NormalizeEmail(c.in); got != c.want {
			t.Errorf("NormalizeEmail(%q) = %q, want %q", c.in, got, c.want)
		}
	}
	if got := NormalizeEmail(42); got != "" {
		t.Errorf("NormalizeEmail(42) = %q", got)
	}
	if got := MaskEmail("ana@example.com"); got != "a…@e…" {
		t.Errorf("MaskEmail = %q", got)
	}
	if got := MaskEmail(""); got != "?…@?…" {
		t.Errorf("MaskEmail(\"\") = %q", got)
	}
}

var codeRe = regexp.MustCompile(`^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$`)

func TestResetCodes(t *testing.T) {
	code, err := MakeResetCode()
	if err != nil {
		t.Fatal(err)
	}
	if !codeRe.MatchString(code) {
		t.Fatalf("code %q is not readable", code)
	}
	stored := core.Obj{"h": HashResetCode(code), "exp": core.NowMs() + 60000}
	if strings.Contains(core.Str(stored, "h"), code) {
		t.Fatal("the code is in the stored value")
	}
	typed := strings.ReplaceAll(strings.ToLower(code), "-", " ")
	if !ResetCodeMatches(typed, stored) {
		t.Fatal("the code typed with spaces and lower case did not match")
	}
	other, err := MakeResetCode()
	if err != nil {
		t.Fatal(err)
	}
	if ResetCodeMatches(other, stored) {
		t.Fatal("another code matched")
	}
	expired := core.Obj{"h": HashResetCode(code), "exp": core.NowMs() - 1}
	if ResetCodeMatches(code, expired) {
		t.Fatal("an expired code matched")
	}
	if ResetCodeMatches(code, nil) {
		t.Fatal("no stored code matched")
	}
	if ResetCodeMatches(code, core.Obj{"h": "nothex", "exp": core.NowMs() + 60000}) {
		t.Fatal("a stored value that is not a hash matched")
	}
}

// ErrBusy answers exactly what server.js answers for a BusyError.
func TestBusyAnswer(t *testing.T) {
	res := core.Fail(ErrBusy)
	if res.Status != 503 {
		t.Fatalf("status %d", res.Status)
	}
	if got := res.Header.Get("Retry-After"); got != "2" {
		t.Fatalf("Retry-After %q", got)
	}
	want := `{"code":"busy","error":"the server is busy, try again in a moment"}`
	if string(res.Body) != want {
		t.Fatalf("body %s", res.Body)
	}
}

// Every slot and the queue behind them taken is ErrBusy, not a wait forever.
func TestPoolBusy(t *testing.T) {
	for i := 0; i < slots; i++ {
		if err := acquire(); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	for i := 0; i < queue; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := acquire(); err == nil {
				release()
			}
		}()
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		qmu.Lock()
		n := waiting
		qmu.Unlock()
		if n == queue {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("only %d of %d queued", n, queue)
		}
		time.Sleep(time.Millisecond)
	}
	_, err := HashPassword("correct horse battery")
	if !errors.Is(err, ErrBusy) {
		t.Fatalf("a full pool answered %v", err)
	}
	for i := 0; i < slots; i++ {
		release()
	}
	wg.Wait()
}

// TestHashVerifiesInNode is the other direction of the byte-compatibility check: a hash this
// package made, read and verified by api/password.js's own algorithm on Node.
func TestHashVerifiesInNode(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	h, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	script := `const c=require('crypto');
const m=/^\$scrypt\$v=1\$ln=(\d+),r=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(process.argv[1]);
if(!m)process.exit(2);
const N=2**+m[1],r=+m[2],p=+m[3];
const salt=Buffer.from(m[4],'base64'),want=Buffer.from(m[5],'base64');
const key=c.scryptSync(process.argv[2].normalize('NFKC'),salt,want.length,{N,r,p,maxmem:128*N*r*p+16*1024*1024});
process.exit(key.equals(want)?0:1);`
	if out, err := exec.Command(node, "-e", script, h, "correct horse battery").CombinedOutput(); err != nil {
		t.Fatalf("node rejected a hash this package made: %v %s", err, out)
	}
}
