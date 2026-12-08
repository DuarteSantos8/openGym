// The OAuth server's routes (server.js 2436-2566): the discovery documents, registration, the
// authorize redirect to the consent page, approve/deny with a session, the token endpoint and
// RFC 7009 revocation.

package oauthroutes

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"go.laravel.com/web"

	"app/core"
	"app/oauth"
	"app/platform"
	"app/tokens"
)

// meta is the RFC 8414 discovery document.
func meta(*web.Request) *web.Response {
	return core.JSON(200, oauth.AuthServerMetadata(oauthOrigin()))
}

// resource is the RFC 9728 document `issuer` serves for the MCP address.
func resource(*web.Request) *web.Response {
	return core.JSON(200, oauth.ProtectedResourceMetadata(oauthOrigin(), ""))
}

// oauthBudget is the per-address budget on registering a client and starting a sign-in, both of
// which anyone may call without a session.
func oauthBudget(r *web.Request) *web.Response {
	if oauthAnon == nil {
		return nil
	}
	if wait := oauthAnon.Take(platform.LimitAddress(r)); wait != 0 {
		return platform.TooMany(wait)
	}
	return nil
}

func register(r *web.Request) *web.Response {
	if res := oauthBudget(r); res != nil {
		return res
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		body = core.Obj{}
	}
	out := oauth.RegisterClient(core.DB, body, core.NowMs())
	if out.Status == 201 {
		_ = core.SaveDB()
	}
	return core.JSON(out.Status, out.Body)
}

func authorize(r *web.Request) *web.Response {
	if res := oauthBudget(r); res != nil {
		return res
	}
	q := r.URL.Query()
	opts := oauth.StartOptions{Issuer: oauthOrigin(), Resource: mcpResource()}
	if oauth.IsCimdID(q.Get("client_id")) {
		var c oauth.CimdResult
		core.Yield(func() {
			c = oauth.ResolveCimd(q.Get("client_id"), oauth.CimdOptions{Client: cimdClient})
		})
		if !c.Ok {
			return plain(400, "openGym could not start this sign-in: "+c.Error)
		}
		opts.Client = c.Client
	}
	st := oauth.StartAuthorize(core.DB, q, oauthPending, core.NowMs(), opts)
	if st.Ok {
		return redirectTo(oauthOrigin() + "/#/connect/" + st.Request.ID)
	}
	if st.Redirect != "" {
		return redirectTo(st.Redirect)
	}
	return plain(400, "openGym could not start this sign-in: "+st.Error)
}

func request(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	d := oauth.DescribeRequest(oauthPending, r.URL.Query().Get("id"), core.NowMs())
	if d == nil {
		return core.JSON(404, core.Obj{"error": "this sign-in has expired; start it again from the assistant", "code": "expired"})
	}
	return core.JSON(200, d)
}

func approve(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	var made core.Obj
	now := core.NowMs()
	out, err := oauth.Approve(oauthPending, oauthCodes, core.Text(body["id"]),
		oauth.ApproveOptions{Scopes: core.Sub(body, "scopes"), Days: body["days"]},
		func(name string, scopes core.Obj, days any) (oauth.Token, error) {
			// At the token limit an earlier connection of an assistant makes room, the one used least
			// recently: reconnecting Claude ten times must not end at a screen that cannot say yes.
			value, row, err := tokens.CreateToken(core.DB, user, tokens.CreateOptions{
				Name: name, Scopes: scopes, Days: days,
				Evict: func(row core.Obj) bool { return core.Truthy(row["connector"]) },
			}, now)
			if err != nil {
				return oauth.Token{}, err
			}
			made = row
			var expiresIn *float64
			if core.Truthy(row["exp"]) {
				secs := math.Floor((core.Num(row, "exp")-core.NowMs())/1000 + 0.5)
				expiresIn = &secs
			}
			return oauth.Token{Value: value, Scopes: core.Sub(row, "scopes"), ExpiresIn: expiresIn, Row: row}, nil
		}, now)
	if err != nil {
		var se *tokens.ScopeError
		if errors.As(err, &se) {
			return core.JSON(se.Status, core.Obj{"error": se.Message, "code": se.Code})
		}
		return core.Fail(err)
	}
	if !out.Ok {
		return core.JSON(out.Status, core.Obj{"error": out.Error, "code": "expired"})
	}
	_ = core.SaveDB()
	platform.Audit(r, "auth.token.create", core.Obj{"user": user, "msg": core.Str(made, "name")})
	platform.LogToken(core.Str(user, "id"), "token.create", made)
	return core.JSON(200, core.Obj{"redirect": out.Redirect})
}

func deny(r *web.Request) *web.Response {
	user := core.ReadSession(r)
	if user == nil {
		return core.Err(401, "not signed in")
	}
	body, err := core.ReadBody(r, false)
	if err != nil {
		return core.Fail(err)
	}
	out := oauth.Deny(oauthPending, core.Text(body["id"]))
	if !out.Ok {
		return core.JSON(out.Status, core.Obj{"error": out.Error, "code": "expired"})
	}
	return core.JSON(200, core.Obj{"redirect": out.Redirect})
}

func tokenEndpoint(r *web.Request) *web.Response {
	form, err := readForm(r)
	if err != nil {
		return core.Fail(err)
	}
	if form.Get("client_id") == "" {
		if id := oauth.BasicClientId(r.Header.Get("Authorization")); id != "" {
			form.Set("client_id", id)
		}
	}
	if form.Get("grant_type") == "refresh_token" {
		out := oauth.Refresh(core.DB, form, core.UserByID, core.NowMs())
		if out.Changed {
			_ = core.SaveDB()
		}
		return oauthJSON(out.Status, out.Body)
	}
	out := oauth.Exchange(oauthCodes, form, core.DB, core.NowMs())
	if out.Status == 200 {
		_ = core.SaveDB()
	}
	return oauthJSON(out.Status, out.Body)
}

func revoke(r *web.Request) *web.Response {
	form, err := readForm(r)
	if err != nil {
		return core.Fail(err)
	}
	row := oauth.Revocable(core.DB, form.Get("token"), func(v string) core.Obj {
		return tokens.FindToken(core.DB, v, core.UserByID)
	})
	if row != nil {
		uid := core.Str(row, "userId")
		for _, gone := range tokens.RevokeTokens(core.DB, uid, core.Str(row, "id")) {
			platform.LogToken(uid, "token.end", gone)
		}
		_ = core.SaveDB()
	}
	res := &web.Response{Status: 200, Header: http.Header{}}
	res.Header.Set("Cache-Control", "no-store")
	return res
}

// redirectTo is the 302 the consent page and the client's callback get: Location, no-store, no body.
func redirectTo(location string) *web.Response {
	res := &web.Response{Status: 302, Header: http.Header{}}
	res.Header.Set("Location", location)
	res.Header.Set("Cache-Control", "no-store")
	return res
}

// oauthJSON is the token endpoint's own answer: Pragma as well as no-store (RFC 6749 5.1).
func oauthJSON(status int, body core.Obj) *web.Response {
	raw, err := core.Marshal(body)
	if err != nil {
		return core.Err(500, "server error")
	}
	res := &web.Response{Status: status, Header: http.Header{}, Body: raw}
	res.Header.Set("Content-Type", "application/json")
	res.Header.Set("Cache-Control", "no-store")
	res.Header.Set("Pragma", "no-cache")
	return res
}

// plain is the 400 an authorize request that cannot even be sent back gets (the error is shown
// here, never redirected to an unverified address).
func plain(status int, text string) *web.Response {
	res := &web.Response{Status: status, Header: http.Header{}, Body: []byte(text)}
	res.Header.Set("Content-Type", "text/plain; charset=utf-8")
	res.Header.Set("Cache-Control", "no-store")
	return res
}

// readForm is a form body, the way RFC 6749 sends the token request (JSON taken too), at most
// 16 KB. A body that is neither is a form with no fields, never a client error.
func readForm(r *web.Request) (url.Values, error) {
	var raw []byte
	var err error
	core.Yield(func() { raw, err = io.ReadAll(io.LimitReader(r.Body, 16385)) }) // an await: a slow client holds up nobody
	if err != nil {
		return nil, fmt.Errorf("%w: %v", core.ErrClientGone, err)
	}
	if len(raw) > 16384 {
		return nil, &core.HttpError{Status: 413, Message: "body too large"}
	}
	form := url.Values{}
	if strings.Contains(strings.ToLower(r.Header.Get("Content-Type")), "json") {
		var v any
		if len(bytes.TrimSpace(raw)) == 0 || core.Unmarshal(raw, &v) != nil {
			return form, nil
		}
		switch x := v.(type) {
		case core.Obj:
			for k, val := range x {
				form.Set(k, jsString(val))
			}
		case core.Arr:
			for i, val := range x {
				form.Set(strconv.Itoa(i), jsString(val))
			}
		}
		return form, nil
	}
	parsed, _ := url.ParseQuery(string(raw))
	if parsed == nil {
		parsed = form
	}
	return parsed, nil
}

// jsString is JavaScript's String(v) for a decoded JSON value: what the token endpoint's JSON
// body turns each field into before URLSearchParams sees it.
func jsString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return core.JSNumber(x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	case nil:
		return "null"
	case core.Arr:
		parts := make([]string, len(x))
		for i, e := range x {
			if e != nil { // Array.prototype.join writes null and undefined as nothing
				parts[i] = jsString(e)
			}
		}
		return strings.Join(parts, ",")
	}
	return "[object Object]"
}
