package netguard

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"time"
)

// ErrBlocked is what a refusal matches (Node's EBLOOCKED and EPUSHBLOCKED codes): an outbox must
// not retry it.
var ErrBlocked = errors.New("blocked address")

type blocked struct{ msg string }

func (e *blocked) Error() string        { return e.msg }
func (e *blocked) Is(target error) bool { return target == ErrBlocked }
func refuse(msg string) error           { return &blocked{msg: msg} }

// GuardedDialContext is the push sender's dialer (the JS guardedLookup): every address the name
// resolves to is checked, and the connection goes to the address that was checked, so a DNS
// rebind between the lookup and the connect cannot slip through.
func GuardedDialContext(ctx context.Context, network, address string) (net.Conn, error) {
	return dialChecked(ctx, network, address, func(host, ip string) error {
		if IsPrivateAddr(ip) {
			return refuse("refusing to connect to a private address: " + host)
		}
		return nil
	}, false)
}

// OutboundDialContext is the integrations' dialer (the JS outboundLookup): plain is true for the
// agent an http:// webhook uses, which may only reach the home network.
func OutboundDialContext(allowLan, plain bool) func(context.Context, string, string) (net.Conn, error) {
	return func(ctx context.Context, network, address string) (net.Conn, error) {
		return dialChecked(ctx, network, address, func(host, ip string) error {
			if !OutboundAddrOk(ip, allowLan, plain) {
				return refuse("refusing to connect to that address: " + host)
			}
			return nil
		}, true)
	}
}

// dialChecked resolves once, refuses the whole name when any of its addresses is refused (as the
// JS does), then dials the checked addresses.
func dialChecked(ctx context.Context, network, address string, check func(host, ip string) error, refuseEmpty bool) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	var addrs []netip.Addr
	if a, err := netip.ParseAddr(host); err == nil {
		addrs = append(addrs, a)
	} else {
		addrs, err = net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			return nil, err
		}
	}
	if len(addrs) == 0 {
		if refuseEmpty {
			return nil, refuse("refusing to connect to that address: " + host)
		}
		return nil, errors.New("no address for " + host)
	}
	for _, a := range addrs {
		if err := check(host, a.String()); err != nil {
			return nil, err
		}
	}
	d := &net.Dialer{Timeout: 30 * time.Second}
	var last error
	for _, a := range addrs {
		c, err := d.DialContext(ctx, network, net.JoinHostPort(a.String(), port))
		if err == nil {
			return c, nil
		}
		last = err
	}
	return nil, last
}

// NewTransport is an http.Transport whose every connection is checked by dial. No proxy: a proxy
// would resolve the name itself and slip past the check. Keep-alives off, as the Node agents do.
func NewTransport(dial func(context.Context, string, string) (net.Conn, error)) *http.Transport {
	return &http.Transport{
		Proxy:               nil,
		DialContext:         dial,
		DisableKeepAlives:   true,
		TLSHandshakeTimeout: 30 * time.Second,
	}
}

// schemeTransport sends plain http only where the webhook's http agent would. Push is https only.
type schemeTransport struct {
	https, plain *http.Transport
	allowPlain   bool
	plainErr     string
}

func (t *schemeTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	switch {
	case r.URL.Scheme == "https":
		return t.https.RoundTrip(r)
	case t.allowPlain && r.URL.Scheme == "http":
		return t.plain.RoundTrip(r)
	}
	return nil, refuse(t.plainErr)
}

// NewClient is the push sender's client: https only, private addresses refused, and every redirect
// judged again before it is followed.
func NewClient(timeout time.Duration) *http.Client {
	c := &http.Client{
		Timeout:   timeout,
		Transport: &schemeTransport{https: NewTransport(GuardedDialContext), plainErr: "endpoint must be an https:// URL"},
	}
	c.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		if req.URL.Scheme != "https" {
			return refuse("endpoint must be an https:// URL")
		}
		if bad := PushEndpointError(req.URL.String()); bad != "" {
			return refuse(bad)
		}
		return nil
	}
	return c
}

// NewOutboundClient is the client every integration uses (webhooks, Strava, OIDC): https to the
// internet, http only to the home network when INTEGRATIONS_ALLOW_LAN opened it, and every
// redirect judged again before it is followed.
func NewOutboundClient(timeout time.Duration, allowLan bool) *http.Client {
	c := &http.Client{
		Timeout: timeout,
		Transport: &schemeTransport{
			https:      NewTransport(OutboundDialContext(allowLan, false)),
			plain:      NewTransport(OutboundDialContext(allowLan, true)),
			allowPlain: allowLan,
			plainErr:   "url must start with https://",
		},
	}
	c.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("stopped after 10 redirects")
		}
		if bad := OutboundURLError(req.URL.String(), allowLan); bad != "" {
			return refuse(bad)
		}
		return nil
	}
	return c
}
