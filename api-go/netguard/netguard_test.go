package netguard

import (
	"context"
	"crypto/tls"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// withAllowed sets ALLOWED_PRIVATE_IPS for one test and restores the empty list afterwards.
func withAllowed(t *testing.T, raw string) *BlockList {
	t.Helper()
	list := ParseAllowedPrivateIPs(raw)
	allowedPrivate.Store(list)
	t.Cleanup(func() { allowedPrivate.Store(&BlockList{}) })
	return list
}

func TestIsPrivateAddrIPv4(t *testing.T) {
	withAllowed(t, "")
	cases := map[string]bool{
		// refused
		"0.0.0.0": true, "0.1.2.3": true,
		"10.0.0.1": true, "10.255.255.255": true,
		"127.0.0.1": true, "127.255.255.255": true,
		"169.254.169.254": true, "169.254.0.1": true,
		"172.16.0.1": true, "172.31.255.255": true,
		"192.168.0.1": true, "192.168.1.10": true,
		"192.0.0.1": true, "192.0.2.5": true,
		"100.64.0.1": true, "100.127.255.255": true,
		"198.18.0.1": true, "198.19.255.255": true,
		"224.0.0.1": true, "239.255.255.255": true, "255.255.255.255": true,
		// the regex path runs even on a string that is not a valid address, as in the JS
		"999.1.2.3": true,
		// allowed
		"8.8.8.8": false, "1.1.1.1": false, "93.184.216.34": false,
		"11.0.0.1": false, "126.0.0.1": false, "128.0.0.1": false,
		"169.253.0.1": false,
		"172.15.0.1":  false, "172.32.0.1": false,
		"192.169.0.1": false,
		"100.63.0.1":  false, "100.128.0.1": false,
		"198.17.0.1": false, "198.20.0.1": false,
		"223.255.255.255": false,
		// not an address at all
		"": false, "nope": false, "1.2.3.4.5": false,
	}
	for ip, want := range cases {
		if got := IsPrivateAddr(ip); got != want {
			t.Errorf("IsPrivateAddr(%q) = %v, want %v", ip, got, want)
		}
	}
}

func TestIsPrivateAddrIPv6(t *testing.T) {
	withAllowed(t, "")
	cases := map[string]bool{
		// refused
		"::": true, "::1": true,
		"::ffff:127.0.0.1": true, "::ffff:7f00:1": true,
		"::ffff:10.1.2.3": true, "::ffff:169.254.169.254": true,
		"::ffff:172.20.1.1": true,
		"::10.0.0.1":        true, // IPv4-compatible
		"fe80::1":           true,
		"fe80::1%eth0":      true, // zone id stripped before judging
		"FE80::1":           true,
		"fec0::1":           true,
		"fc00::1":           true, "fd00::1": true, "fd12::1": true,
		"ff02::1": true, "ff05::2": true,
		"64:ff9b::a00:1":  true, // NAT64 of 10.0.0.1
		"64:ff9b::7f00:1": true, // NAT64 of 127.0.0.1
		"64:ff9b:1::1":    true, // local-use NAT64 64:ff9b:1::/48
		"2002:a00:1::":    true, // 6to4 of 10.0.0.1
		"2002:7f00:1::":   true, // 6to4 of 127.0.0.1
		// allowed
		"2606:4700::1111":  false,
		"::ffff:8.8.8.8":   false,
		"64:ff9b::808:808": false, // NAT64 of 8.8.8.8
		"2002:808:808::":   false, // 6to4 of 8.8.8.8
		"2001:db8::1":      false, // documentation block, not refused by the JS either
		"1.2.3.4":          false,
	}
	for ip, want := range cases {
		if got := IsPrivateAddr(ip); got != want {
			t.Errorf("IsPrivateAddr(%q) = %v, want %v", ip, got, want)
		}
	}
}

func TestIPv6Groups(t *testing.T) {
	cases := []struct {
		in   string
		want []uint16
	}{
		{"::", []uint16{0, 0, 0, 0, 0, 0, 0, 0}},
		{"::1", []uint16{0, 0, 0, 0, 0, 0, 0, 1}},
		{"1::", []uint16{1, 0, 0, 0, 0, 0, 0, 0}},
		{"1:2:3:4:5:6:7:8", []uint16{1, 2, 3, 4, 5, 6, 7, 8}},
		{"2001:DB8::1", []uint16{0x2001, 0x0db8, 0, 0, 0, 0, 0, 1}},
		{"0000:0000:0000:0000:0000:0000:0000:0001", []uint16{0, 0, 0, 0, 0, 0, 0, 1}},
		{"::ffff:127.0.0.1", []uint16{0, 0, 0, 0, 0, 0xffff, 0x7f00, 1}},
		{"::ffff:7f00:1", []uint16{0, 0, 0, 0, 0, 0xffff, 0x7f00, 1}},
		{"fe80::1%eth0", []uint16{0xfe80, 0, 0, 0, 0, 0, 0, 1}},
		{"1.2.3.4", nil},
		{"", nil},
		{"nope", nil},
	}
	for _, c := range cases {
		got := IPv6Groups(c.in)
		if len(got) != len(c.want) {
			t.Fatalf("IPv6Groups(%q) = %v, want %v", c.in, got, c.want)
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Fatalf("IPv6Groups(%q) = %v, want %v", c.in, got, c.want)
			}
		}
	}
}

// The cases of api/test/server-push-allowed-private.test.js.
func TestAllowedPrivateIPs(t *testing.T) {
	withAllowed(t, "10.0.0.0/8, 100.64.0.1-100.64.0.9 192.168.1.50,fd00::/8")
	allowed := []string{
		"10.1.2.3", "10.255.255.255",
		"100.64.0.1", "100.64.0.5", "100.64.0.9",
		"192.168.1.50",
		"fd12::1",
	}
	blocked := []string{
		"100.64.0.10", "100.64.0.0",
		"192.168.1.51", "192.168.1.1",
		"127.0.0.1", "169.254.169.254", "172.16.0.1",
		"fc00::1", "fe80::1", "::1", "::ffff:127.0.0.1",
	}
	for _, ip := range allowed {
		if IsPrivateAddr(ip) {
			t.Errorf("%s should be allowed by ALLOWED_PRIVATE_IPS", ip)
		}
		if !IsAllowedPrivateAddr(ip) {
			t.Errorf("IsAllowedPrivateAddr(%s) = false, want true", ip)
		}
	}
	// An IPv4-mapped form is matched against the IPv4 entries too, as Node's BlockList does, so
	// the server test's [::ffff:10.1.2.3] is opened by 10.0.0.0/8.
	if IsPrivateAddr("::ffff:10.1.2.3") {
		t.Error("::ffff:10.1.2.3 should follow 10.1.2.3 through the allow-list")
	}
	if !IsAllowedPrivateAddr("::ffff:10.1.2.3") {
		t.Error("::ffff:10.1.2.3 should be on 10.0.0.0/8")
	}
	for _, ip := range blocked {
		if !IsPrivateAddr(ip) {
			t.Errorf("%s should stay blocked", ip)
		}
		if IsAllowedPrivateAddr(ip) {
			t.Errorf("IsAllowedPrivateAddr(%s) = true, want false", ip)
		}
	}
	// The allow-list never opens a public address; it only removes the refusal.
	if IsAllowedPrivateAddr("8.8.8.8") {
		t.Error("8.8.8.8 is on no list")
	}
	if IsPrivateAddr("8.8.8.8") {
		t.Error("8.8.8.8 must stay reachable")
	}
}

// "an invalid entry is reported and ignored while valid ones still apply".
func TestAllowedPrivateIPsInvalidEntries(t *testing.T) {
	list := withAllowed(t, "bogus, 10.0.0.0/99, 172.16.0.0/12")
	if list.Check("10.1.2.3") {
		t.Error("10.0.0.0/99 must not open 10.0.0.0/8")
	}
	if !list.Check("172.20.0.1") {
		t.Error("172.16.0.0/12 must still apply")
	}
	// A reversed range, a mixed-family range and a host with host bits in its CIDR.
	list = withAllowed(t, "10.0.0.9-10.0.0.1, fd00::1-10.0.0.1, 192.168.5.5/16")
	if list.Check("10.0.0.5") {
		t.Error("a reversed range must be ignored")
	}
	if list.Check("10.0.0.1") {
		t.Error("a mixed-family range must be ignored")
	}
	if !list.Check("192.168.1.1") {
		t.Error("192.168.5.5/16 must be read as 192.168.0.0/16")
	}
	if list.Check("192.169.1.1") {
		t.Error("192.168.5.5/16 must not open 192.169.0.0/16")
	}
}

func TestIsLANAddr(t *testing.T) {
	withAllowed(t, "")
	cases := map[string]bool{
		"10.0.0.5":           true,
		"172.16.0.1":         true,
		"172.31.255.255":     true,
		"172.32.1.1":         false,
		"172.15.0.1":         false,
		"192.168.1.10":       true,
		"100.64.0.1":         true,
		"100.101.102.103":    true,
		"100.127.255.255":    true,
		"100.63.0.1":         false,
		"100.128.0.1":        false,
		"8.8.8.8":            false,
		"127.0.0.1":          false,
		"169.254.169.254":    false,
		"fd00::1":            true,
		"fc00::1":            true,
		"fe80::1":            false,
		"::1":                false,
		"::ffff:10.0.0.1":    true,
		"::ffff:192.168.1.1": true,
		"[fd00::1]":          true,
		"nope":               false,
	}
	for ip, want := range cases {
		if got := IsLANAddr(ip); got != want {
			t.Errorf("IsLANAddr(%q) = %v, want %v", ip, got, want)
		}
	}
}

func TestOutboundAddrOk(t *testing.T) {
	withAllowed(t, "192.168.1.50")
	cases := []struct {
		ip       string
		allowLan bool
		plain    bool
		want     bool
	}{
		{"93.184.216.34", true, true, false}, // plain http never to the internet
		{"93.184.216.34", false, false, true},
		{"8.8.8.8", true, false, true},
		{"10.0.0.5", false, false, false},
		{"10.0.0.5", true, false, true},
		{"10.0.0.5", false, true, false},
		{"10.0.0.5", true, true, true},
		{"127.0.0.1", true, true, false},
		{"169.254.169.254", true, false, false},
		{"224.0.0.1", true, false, false},
		{"fd00::1", true, false, true},
		{"fd00::1", false, false, false},
		{"192.168.1.50", false, false, true}, // an address the admin listed
		{"192.168.1.50", false, true, false}, // plain still needs the LAN door
		{"192.168.1.50", true, true, true},
	}
	for _, c := range cases {
		if got := OutboundAddrOk(c.ip, c.allowLan, c.plain); got != c.want {
			t.Errorf("OutboundAddrOk(%q, allowLan=%v, plain=%v) = %v, want %v",
				c.ip, c.allowLan, c.plain, got, c.want)
		}
	}
}

// The URL cases of api/test/integrations.test.js.
func TestOutboundURLError(t *testing.T) {
	withAllowed(t, "")
	refused := []string{
		"http://example.com/x", "ftp://example.com", "https://user:pw@example.com/",
		"https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/x",
		"https://192.168.1.10:8123/api/webhook/x", "https://169.254.169.254/latest",
		"https://[::1]/x", "https://[fd00::1]/x", "https://[::ffff:127.0.0.1]/x",
		"https://0.0.0.0/", "not a url", "",
		"https://x.com/" + strings.Repeat("a", 3000),
		// Go's url.Parse keeps these as written; `new URL` reads them as 127.0.0.1
		"https://0x7f000001/x", "https://0x7f.1/x", "https://2130706433/x",
		// `new URL` refuses these outright
		"https://1.2.3.4.5/x", "https://999.1.2.3/x",
		// `new URL` reads these as 127.0.0.1: a trailing dot and the octal/hex labels
		"https://127.0.0.1./x", "https://0x7f.0x0.0x0.0x1/x", "https:/127.0.0.1/x",
	}
	for _, u := range refused {
		if got := OutboundURLError(u, false); got == "" {
			t.Errorf("OutboundURLError(%q) = ok, want a refusal", u)
		}
	}
	if got := OutboundURLError("https://hooks.example.com/abc", false); got != "" {
		t.Errorf("a public https webhook was refused: %q", got)
	}
	if got := OutboundURLError("https://8.8.8.8/x", false); got != "" {
		t.Errorf("a public https address was refused: %q", got)
	}
	if got := OutboundURLError("https:/hooks.example.com/abc", false); got != "" {
		t.Errorf("a one-slash URL, which a browser reads as https://, was refused: %q", got)
	}
	// INTEGRATIONS_ALLOW_LAN: the home network, over http too, and still never loopback or metadata.
	openLan := []string{
		"http://192.168.1.10:8123/api/webhook/x", "https://10.0.0.5/x",
		"http://100.101.102.103/x", "http://[fd00::1]:1880/x",
		"http://homeassistant.lan:8123/x", "http://0x0a.0.0.1/x",
	}
	for _, u := range openLan {
		if got := OutboundURLError(u, true); got != "" {
			t.Errorf("OutboundURLError(%q, allowLan) = %q, want ok", u, got)
		}
	}
	stillShut := []string{
		"http://127.0.0.1/x", "https://169.254.169.254/x", "http://[::1]/x",
		"http://8.8.8.8/x", "http://0.0.0.0/", "http://224.0.0.1/",
	}
	for _, u := range stillShut {
		if got := OutboundURLError(u, true); got == "" {
			t.Errorf("OutboundURLError(%q, allowLan) = ok, want a refusal", u)
		}
	}
}

func TestPushEndpointError(t *testing.T) {
	withAllowed(t, "")
	ok := []string{
		"https://fcm.googleapis.com/fcm/send/abc",
		"https://8.8.8.8/x",
		"https://0x08080808/x", // 8.8.8.8, a public address
	}
	for _, u := range ok {
		if got := PushEndpointError(u); got != "" {
			t.Errorf("PushEndpointError(%q) = %q, want ok", u, got)
		}
	}
	cases := map[string]string{
		"http://example.com/x":                       "endpoint must be an https:// URL",
		"ftp://example.com/x":                        "endpoint must be an https:// URL",
		"https://user:pw@example.com/x":              "endpoint must not carry credentials",
		"https://127.0.0.1/x":                        "endpoint must not point at a private address",
		"https://[::1]/x":                            "endpoint must not point at a private address",
		"https://10.0.0.5/x":                         "endpoint must not point at a private address",
		"https://169.254.169.254/latest":             "endpoint must not point at a private address",
		"https://0x7f000001/x":                       "endpoint must not point at a private address",
		"https:/10.1.2.3/x":                          "endpoint must not point at a private address",
		"https://[0:0:0:0:0:0:0:1]/x":                "endpoint must not point at a private address",
		"not a url":                                  "endpoint is not a valid URL",
		"https://1.2.3.4.5/x":                        "endpoint is not a valid URL",
		"https://x.com/" + strings.Repeat("a", 3000): "endpoint is too long",
	}
	for u, want := range cases {
		if got := PushEndpointError(u); got != want {
			t.Errorf("PushEndpointError(%q) = %q, want %q", u, got, want)
		}
	}
	if got := PushEndpointError("https://x.com/" + strings.Repeat("a", 2048-len("https://x.com/"))); got != "" {
		t.Errorf("a 2048-byte endpoint was refused: %q", got)
	}
}

// The ported JS tests: localhost resolves to a loopback address, which the guard refuses.
func TestGuardedDialRefusesLocalhost(t *testing.T) {
	withAllowed(t, "")
	if _, err := GuardedDialContext(context.Background(), "tcp", "localhost:80"); !errors.Is(err, ErrBlocked) {
		t.Fatalf("GuardedDialContext(localhost) = %v, want ErrBlocked", err)
	}
	if _, err := GuardedDialContext(context.Background(), "tcp", "127.0.0.1:80"); !errors.Is(err, ErrBlocked) {
		t.Fatalf("GuardedDialContext(127.0.0.1) = %v, want ErrBlocked", err)
	}
	// The home network does not open loopback either.
	lan := OutboundDialContext(true, true)
	if _, err := lan(context.Background(), "tcp", "localhost:80"); !errors.Is(err, ErrBlocked) {
		t.Fatalf("OutboundDialContext(allowLan)(localhost) = %v, want ErrBlocked", err)
	}
}

func TestDialRefusesBeforeConnecting(t *testing.T) {
	withAllowed(t, "")
	// A listener on loopback: the guard must refuse the address, so nothing is ever accepted.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("a refused address was connected to")
	}))
	defer srv.Close()
	if _, err := GuardedDialContext(context.Background(), "tcp", strings.TrimPrefix(srv.URL, "http://")); !errors.Is(err, ErrBlocked) {
		t.Fatalf("dial = %v, want ErrBlocked", err)
	}
	client := NewOutboundClient(time.Second, true)
	if _, err := client.Get(srv.URL); !errors.Is(err, ErrBlocked) {
		t.Fatalf("Get(loopback) = %v, want ErrBlocked", err)
	}
}

func TestClientRefusesPrivateAndPlain(t *testing.T) {
	withAllowed(t, "")
	c := NewClient(2 * time.Second)
	if _, err := c.Get("https://127.0.0.1/x"); !errors.Is(err, ErrBlocked) {
		t.Fatalf("push client to loopback = %v, want ErrBlocked", err)
	}
	// Push is https only, as the Node https.Agent is.
	if _, err := c.Get("http://example.com/x"); !errors.Is(err, ErrBlocked) {
		t.Fatalf("push client over http = %v, want ErrBlocked", err)
	}
}

// A redirect is judged again before it is followed: the second hop is refused.
func TestRedirectIsRechecked(t *testing.T) {
	withAllowed(t, "127.0.0.1")
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://169.254.169.254/latest/meta-data", http.StatusFound)
	}))
	defer target.Close()

	client := NewOutboundClient(2*time.Second, true)
	_, err := client.Get(target.URL + "/x")
	if !errors.Is(err, ErrBlocked) {
		t.Fatalf("redirect to a private address = %v, want ErrBlocked", err)
	}
}

func TestRedirectToHttpIsRefused(t *testing.T) {
	withAllowed(t, "127.0.0.1")
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://example.com/x", http.StatusFound)
	}))
	defer srv.Close()

	client := NewClient(2 * time.Second)
	client.Transport.(*schemeTransport).https.TLSClientConfig = &tls.Config{InsecureSkipVerify: true}
	if _, err := client.Get(srv.URL + "/x"); !errors.Is(err, ErrBlocked) {
		t.Fatalf("push redirect over http = %v, want ErrBlocked", err)
	}
}
