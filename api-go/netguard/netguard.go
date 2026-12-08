// Package netguard is where this server may connect out to: the port of api/net-guard.js.
//
// A push endpoint, a webhook URL and every other outbound address is chosen by whoever is signed
// in, so they are all judged by the same rules here. A private, loopback, link-local, CGNAT,
// multicast or reserved address is refused; the allow-list (ALLOWED_PRIVATE_IPS) is the one door
// an admin can open, and INTEGRATIONS_ALLOW_LAN opens the home network (RFC 1918, CGNAT, IPv6
// unique local) for integrations only, never loopback or cloud metadata.
//
// The check that has to hold against DNS rebinding is the one on the address actually dialled
// (GuardedDialContext / OutboundDialContext), so a name looked up twice cannot slip through.
package netguard

import (
	"log"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode"

	"app/core"
)

const (
	// MaxPushEndpoint and MaxURLLength bound what a caller may store (GHSA-g65f-rj2m-6wj9).
	MaxPushEndpoint = 2048
	MaxURLLength    = 2048
)

// BlockList is a set of addresses, ranges and CIDR blocks: the Node net.BlockList the JS builds
// from ALLOWED_PRIVATE_IPS. Family is kept as the address form (IPv4, or anything IPv6 including
// the IPv4-mapped forms), the way Node keeps ipv4 and ipv6 apart.
type BlockList struct {
	prefixes []netip.Prefix
	ranges   []ipRange
}

type ipRange struct{ from, to netip.Addr }

// allowedPrivate is ALLOWED_PRIVATE_IPS, read at startup (SetAllowedPrivateIPs from core.OnStart).
// A swap while a dial is in flight is atomic, so a dial never sees a half-built list.
var allowedPrivate atomic.Pointer[BlockList]

// Check reports whether ip is on the list. An IPv4-mapped IPv6 address (::ffff:10.0.0.1) is
// matched against the IPv4 entries too, as Node's BlockList does.
func (b *BlockList) Check(ip string) bool {
	if b == nil {
		return false
	}
	a, ok := parseAddr(stripZone(ip))
	if !ok {
		return false
	}
	return b.match(a) || (a.Is4In6() && b.match(a.Unmap()))
}

func (b *BlockList) match(a netip.Addr) bool {
	for _, p := range b.prefixes {
		if p.Contains(a) {
			return true
		}
	}
	for _, r := range b.ranges {
		if family(r.from) == family(a) && r.from.Compare(a) <= 0 && a.Compare(r.to) <= 0 {
			return true
		}
	}
	return false
}

func (b *BlockList) addPrefix(addr string, bits int) error {
	p, err := netip.ParsePrefix(addr + "/" + strconv.Itoa(bits))
	if err != nil {
		return err
	}
	b.prefixes = append(b.prefixes, p.Masked())
	return nil
}

func (b *BlockList) addAddress(addr string, ipv6 bool) error {
	a, err := parseFamily(addr, ipv6)
	if err != nil {
		return err
	}
	b.prefixes = append(b.prefixes, netip.PrefixFrom(a, a.BitLen()))
	return nil
}

func (b *BlockList) addRange(from, to string, ipv6 bool) error {
	f, err := parseFamily(from, ipv6)
	if err != nil {
		return err
	}
	t, err := parseFamily(to, ipv6)
	if err != nil {
		return err
	}
	if f.Compare(t) > 0 {
		return errRangeBackwards
	}
	b.ranges = append(b.ranges, ipRange{f, t})
	return nil
}

type constError string

func (e constError) Error() string { return string(e) }

const errRangeBackwards = constError("range starts after it ends")

// ParseAllowedPrivateIPs reads ALLOWED_PRIVATE_IPS: single addresses, `a-b` ranges and CIDR
// blocks, separated by commas or whitespace. Anything else is logged and ignored, as in the JS.
func ParseAllowedPrivateIPs(raw string) *BlockList {
	list := &BlockList{}
	for _, entry := range strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || unicode.IsSpace(r) }) {
		rangeParts := strings.Split(entry, "-")
		from := rangeParts[0]
		to := ""
		hasTo := len(rangeParts) > 1
		if hasTo {
			to = rangeParts[1]
		}
		cidrParts := strings.Split(entry, "/")
		addr := cidrParts[0]
		// IPv6 unless the range start and the CIDR address are both IPv4: Node's family guess.
		ipv6 := isIPv6Text(addr) || isIPv6Text(from)
		var err error
		switch {
		case hasTo:
			err = list.addRange(from, to, ipv6)
		case len(cidrParts) > 1 && isPrefixLength(cidrParts[1]):
			bits, _ := strconv.Atoi(cidrParts[1])
			err = list.addPrefix(addr, bits)
		case isIPText(entry):
			err = list.addAddress(entry, ipv6)
		default:
			err = constError("not an address, range or CIDR block")
		}
		if err != nil {
			log.Printf("ALLOWED_PRIVATE_IPS entry %q is not a valid address, range or CIDR block, ignored", truncate(entry, 60))
		}
	}
	return list
}

// SetAllowedPrivateIPs replaces the allow-list. Called once at startup with the environment.
func SetAllowedPrivateIPs(raw string) { allowedPrivate.Store(ParseAllowedPrivateIPs(raw)) }

func init() {
	core.OnStart(func() error {
		SetAllowedPrivateIPs(core.Env("ALLOWED_PRIVATE_IPS"))
		return nil
	})
}

// IsAllowedPrivateAddr is the allow-list door: an admin-listed address is never refused.
func IsAllowedPrivateAddr(v string) bool {
	if !isIPText(v) {
		return false
	}
	return allowedPrivate.Load().Check(v)
}

// IsPrivateAddr reports whether this server must not connect to ip. It is the JS check verbatim:
// a hand-written list of the blocks, never a lookup table that a new spelling can walk around.
func IsPrivateAddr(ip string) bool {
	v := strings.ToLower(ip)
	if IsAllowedPrivateAddr(v) {
		return false
	}
	if m := ipv4Text.FindStringSubmatch(v); m != nil {
		a := atoi(m[1])
		b := atoi(m[2])
		switch {
		case a == 0 || a == 10 || a == 127: // this-network, private, loopback
			return true
		case a == 169 && b == 254: // link-local (cloud metadata)
			return true
		case a == 172 && b >= 16 && b <= 31: // private
			return true
		case a == 192 && b == 168: // private
			return true
		case a == 192 && b == 0: // 192.0.0.0/24, 192.0.2.0/24
			return true
		case a == 100 && b >= 64 && b <= 127: // CGNAT
			return true
		case a == 198 && (b == 18 || b == 19): // benchmarking 198.18.0.0/15
			return true
		case a >= 224: // multicast + reserved
			return true
		}
		return false
	}
	// IPv6 is judged on its eight groups, never on the text: the same address arrives as
	// `::ffff:127.0.0.1` from a resolver, as `::ffff:7f00:1` from a URL, and in whatever spelling
	// a caller chose, and a rule keyed to one spelling misses the others.
	g := IPv6Groups(v)
	if g == nil {
		return false
	}
	zero := func(from, to int) bool {
		for _, x := range g[from:to] {
			if x != 0 {
				return false
			}
		}
		return true
	}
	if zero(0, 5) && g[5] == 0xffff { // IPv4-mapped IPv6
		return isPrivateV4Pair(g[6], g[7])
	}
	if zero(0, 7) && g[7] <= 1 { // unspecified, loopback
		return true
	}
	if g[0]&0xffc0 == 0xfe80 { // link-local fe80::/10
		return true
	}
	if g[0]&0xffc0 == 0xfec0 { // site-local fec0::/10 (deprecated, still routed by some)
		return true
	}
	if g[0]&0xfe00 == 0xfc00 { // unique local fc00::/7
		return true
	}
	if g[0]&0xff00 == 0xff00 { // multicast ff00::/8
		return true
	}
	// The forms that carry an IPv4 address inside: on a host with NAT64 or a 6to4 relay they reach
	// that IPv4 address, so they are judged by it. 64:ff9b:1::/48 is the local-use NAT64 prefix.
	if zero(0, 6) { // IPv4-compatible ::a.b.c.d
		return isPrivateV4Pair(g[6], g[7])
	}
	if g[0] == 0x64 && g[1] == 0xff9b && zero(2, 6) { // NAT64 64:ff9b::/96
		return isPrivateV4Pair(g[6], g[7])
	}
	if g[0] == 0x64 && g[1] == 0xff9b && g[2] == 1 { // local-use NAT64 64:ff9b:1::/48
		return true
	}
	if g[0] == 0x2002 { // 6to4 2002::/16
		return isPrivateV4Pair(g[1], g[2])
	}
	return false
}

func isPrivateV4Pair(hi, lo uint16) bool {
	return IsPrivateAddr(strconv.Itoa(int(hi>>8)) + "." + strconv.Itoa(int(hi&255)) + "." +
		strconv.Itoa(int(lo>>8)) + "." + strconv.Itoa(int(lo&255)))
}

// IPv6Groups is the eight 16-bit groups of an IPv6 literal in any textual form (compressed,
// zero-padded, upper-case, with a dotted IPv4 tail, with or without a zone), or nil when the
// string is not one. server.js's rate limiter keys a client by its /64 with it.
func IPv6Groups(v string) []uint16 {
	if !isIPv6Text(v) {
		return nil
	}
	a, ok := parseAddr(v)
	if !ok {
		return nil
	}
	b := a.As16()
	groups := make([]uint16, 8)
	for i := range groups {
		groups[i] = uint16(b[2*i])<<8 | uint16(b[2*i+1])
	}
	return groups
}

var ipv4Text = regexp.MustCompile(`^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$`)
var digitsDots = regexp.MustCompile(`^[0-9.]+$`)

func atoi(s string) int {
	n, _ := strconv.Atoi(s)
	return n
}

// isLANAddr is a home network: the RFC 1918 blocks, CGNAT (Tailscale and friends) and IPv6
// unique local, the IPv4-mapped forms included.
func IsLANAddr(ip string) bool {
	v := strings.ToLower(trimBrackets(ip))
	if m := ipv4Text.FindStringSubmatch(v); m != nil {
		a := atoi(m[1])
		b := atoi(m[2])
		return a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) || (a == 100 && b >= 64 && b <= 127)
	}
	g := IPv6Groups(v)
	if g == nil {
		return false
	}
	zero := func(from, to int) bool {
		for _, x := range g[from:to] {
			if x != 0 {
				return false
			}
		}
		return true
	}
	if zero(0, 5) && g[5] == 0xffff {
		return IsLANAddr(strconv.Itoa(int(g[6]>>8)) + "." + strconv.Itoa(int(g[6]&255)) + "." +
			strconv.Itoa(int(g[7]>>8)) + "." + strconv.Itoa(int(g[7]&255)))
	}
	return g[0]&0xfe00 == 0xfc00
}

// OutboundAddrOk says whether an outbound integration may open a connection to this address.
// Plain http:// only ever goes to the home network (or an address the admin listed), so a webhook
// cannot send a workout unencrypted across the internet.
func OutboundAddrOk(ip string, allowLan, plain bool) bool {
	v := strings.ToLower(trimBrackets(ip))
	if plain {
		return allowLan && (IsLANAddr(v) || IsAllowedPrivateAddr(v))
	}
	if !IsPrivateAddr(v) {
		return true
	}
	return allowLan && IsLANAddr(v)
}

// PushEndpointError is why a push endpoint is refused, or "". It is the cheap pre-check at
// subscribe time; the dial guard is what actually holds against rebinding, and sendPush runs this
// again because a literal address never reaches the dial guard's resolution.
func PushEndpointError(raw string) string {
	if len(raw) > MaxPushEndpoint {
		return "endpoint is too long"
	}
	u, host, ok := parseURL(raw)
	if !ok {
		return "endpoint is not a valid URL"
	}
	if u.Scheme != "https" {
		return "endpoint must be an https:// URL"
	}
	if hasCredentials(u) {
		return "endpoint must not carry credentials"
	}
	// A literal address is judged right here; a hostname is left to the dial guard.
	if digitsDots.MatchString(host) || strings.Contains(host, ":") {
		if IsPrivateAddr(host) {
			return "endpoint must not point at a private address"
		}
	}
	return ""
}

// OutboundURLError is why a webhook URL is refused, or "". Run when it is added and again before
// every send.
func OutboundURLError(raw string, allowLan bool) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "url required"
	}
	if len(s) > MaxURLLength {
		return "url is too long"
	}
	u, host, ok := parseURL(s)
	if !ok {
		return "url is not valid"
	}
	plain := u.Scheme == "http"
	if u.Scheme != "https" && !(plain && allowLan) {
		if allowLan {
			return "url must start with https:// or http://"
		}
		return "url must start with https://"
	}
	if hasCredentials(u) {
		return "url must not carry a user name or password"
	}
	if host == "" {
		return "url is not valid"
	}
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return "url must not point at this server"
	}
	// A literal address never reaches the agent's lookup (Go connects to it directly), so it is
	// judged here, and the caller runs this again right before each send.
	if isIPText(host) || digitsDots.MatchString(host) {
		if !isIPText(host) {
			return "url is not valid"
		}
		if !OutboundAddrOk(host, allowLan, plain) {
			if allowLan {
				return "url points at an address openGym never calls"
			}
			return "url points at a private address (your admin can allow the home network)"
		}
	}
	return ""
}

// parseURL mirrors `new URL`: ok is false for anything a browser would refuse, including the
// numeric IPv4 forms Go's url.Parse keeps as written (0x7f.1, 2130706433). host is the canonical
// hostname, brackets dropped.
func parseURL(raw string) (u *url.URL, host string, ok bool) {
	parsed, err := url.Parse(raw)
	if err != nil {
		return nil, "", false
	}
	// A browser reads `https:/host` and `https:host` as `https://host`; Go keeps the host in the
	// path (or the opaque part). Only the special schemes do this.
	if parsed.Host == "" && (parsed.Scheme == "http" || parsed.Scheme == "https") {
		rest := strings.ReplaceAll(raw[len(parsed.Scheme)+1:], `\`, "/")
		parsed, err = url.Parse(parsed.Scheme + "://" + strings.TrimLeft(rest, "/"))
		if err != nil {
			return nil, "", false
		}
	}
	if parsed.Scheme == "" || parsed.Host == "" {
		return nil, "", false
	}
	if p := parsed.Port(); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 || n > 65535 {
			return nil, "", false
		}
	}
	host, ok = canonicalHost(parsed.Hostname())
	if !ok {
		return nil, "", false
	}
	return parsed, host, true
}

func hasCredentials(u *url.URL) bool {
	if u.User == nil {
		return false
	}
	if u.User.Username() != "" {
		return true
	}
	_, hasPassword := u.User.Password()
	return hasPassword
}

// canonicalHost lowercases a host the way `new URL` does and turns a numeric IPv4 host into its
// dotted form (0x7f.1 and 2130706433 are both 127.0.0.1 to a browser, and refusing only the
// dotted spelling would let those through the pre-check).
func canonicalHost(host string) (string, bool) {
	host = strings.ToLower(host)
	if host == "" {
		return "", false
	}
	if strings.Contains(host, ":") { // IPv6 literal
		return host, true
	}
	if !endsInNumber(host) {
		return host, true
	}
	return parseWebIPv4(host)
}

// endsInNumber is the WHATWG test that decides whether a host is read as IPv4.
func endsInNumber(host string) bool {
	parts := strings.Split(host, ".")
	last := parts[len(parts)-1]
	if last == "" {
		if len(parts) > 1 {
			last = parts[len(parts)-2]
		} else {
			return false
		}
	}
	if isAllDigits(last) {
		return true
	}
	_, ok := ipv4Number(last)
	return ok
}

// ipv4Number parses one label of a WHATWG IPv4 host: 0x hexadecimal, leading 0 octal, else
// decimal.
func ipv4Number(s string) (uint64, bool) {
	if s == "" {
		return 0, false
	}
	base := 10
	if len(s) > 1 && s[0] == '0' {
		if s[1] == 'x' || s[1] == 'X' {
			base = 16
			s = s[2:]
		} else {
			base = 8
		}
	}
	if s == "" {
		return 0, false
	}
	n, err := strconv.ParseUint(s, base, 64)
	if err != nil {
		return 0, false
	}
	return n, true
}

func parseWebIPv4(host string) (string, bool) {
	parts := strings.Split(host, ".")
	if len(parts) > 1 && parts[len(parts)-1] == "" {
		parts = parts[:len(parts)-1]
	}
	if len(parts) > 4 {
		return "", false
	}
	nums := make([]uint64, len(parts))
	for i, p := range parts {
		n, ok := ipv4Number(p)
		if !ok {
			return "", false
		}
		nums[i] = n
	}
	for _, n := range nums[:len(nums)-1] {
		if n > 255 {
			return "", false
		}
	}
	last := nums[len(nums)-1]
	if last >= 1<<(8*(5-len(nums))) {
		return "", false
	}
	ip := last
	for i, n := range nums[:len(nums)-1] {
		ip += n << (8 * (3 - i))
	}
	if ip > 0xffffffff {
		return "", false
	}
	return strconv.Itoa(int(ip>>24)) + "." + strconv.Itoa(int(ip>>16&255)) + "." +
		strconv.Itoa(int(ip>>8&255)) + "." + strconv.Itoa(int(ip&255)), true
}

func isPrefixLength(s string) bool {
	if len(s) < 1 || len(s) > 3 {
		return false
	}
	return isAllDigits(s)
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func isIPText(v string) bool { return isIPv4Text(v) || isIPv6Text(v) }

func isIPv4Text(v string) bool {
	a, ok := parseAddr(v)
	return ok && a.Is4()
}

func isIPv6Text(v string) bool {
	a, ok := parseAddr(v)
	return ok && !a.Is4()
}

// parseAddr keeps the zone (dialling needs it); callers that compare addresses strip it first.
func parseAddr(v string) (netip.Addr, bool) {
	a, err := netip.ParseAddr(v)
	if err != nil {
		return netip.Addr{}, false
	}
	return a, true
}

func parseFamily(addr string, ipv6 bool) (netip.Addr, error) {
	a, ok := parseAddr(addr)
	if !ok || a.Is4() == ipv6 {
		return netip.Addr{}, constError("not an address of that family")
	}
	return a, nil
}

func family(a netip.Addr) bool { return !a.Is4() }

func stripZone(v string) string {
	if i := strings.IndexByte(v, '%'); i >= 0 {
		return v[:i]
	}
	return v
}

func trimBrackets(v string) string {
	v = strings.TrimPrefix(v, "[")
	return strings.TrimSuffix(v, "]")
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
