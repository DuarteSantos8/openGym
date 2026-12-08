// The audit log: who signed in, who tried and failed, and what an admin changed. One JSON object
// per line in ./data/audit.log, appended and never rewritten in place (server.js 1091-1185).
//
// It deliberately does not live in db.json: that file is rewritten whole on every save, and the
// login/register handshakes are unauthenticated by design, so an audit trail there would turn one
// bogus request into a full db.json rewrite. A line torn by a crash costs one event and is dropped
// on read.

package platform

import (
	"log"
	"math"
	"net"
	"os"
	"regexp"
	"strconv"
	"strings"

	"go.laravel.com/web"

	"app/core"
)

// auditSeq is never reset, not even by a clear: a wiped log leaves a visible id gap.
var (
	auditSeq   int
	auditCount int
)

func auditFile() string { return core.Path("audit.log") }

// auditOn is AUDIT_LOG, on by default: a security feature that ships switched off protects nobody.
func auditOn() bool { return core.EnvNotOff("AUDIT_LOG") }

// envOr0 is `Math.max(0, +(process.env.X || def) || 0)`: an empty value is the default, an
// unparseable or zero one is 0 (0 means "no cap"), and a negative one is 0.
func envOr0(name string, def float64) float64 {
	v := strings.TrimSpace(core.Env(name))
	if v == "" {
		return def
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil || n == 0 {
		return 0
	}
	return math.Max(0, n)
}

func auditMax() float64  { return envOr0("AUDIT_MAX", 5000) } // 0 = no count cap
func auditDays() float64 { return envOr0("AUDIT_DAYS", 90) }  // 0 = no age cap

// auditIP is AUDIT_IP: "full", "net" or "off". Off by default: an address is the one field that
// says where somebody physically is.
var auditIPNet = regexp.MustCompile(`(?i)^(1|true|yes|on|net)$`)

func auditIP() string {
	v := core.Env("AUDIT_IP")
	switch {
	case strings.EqualFold(v, "full"):
		return "full"
	case auditIPNet.MatchString(v):
		return "net"
	}
	return "off"
}

var ipShape = regexp.MustCompile(`^[0-9a-fA-F:.]{3,45}$`)
var ipv4Shape = regexp.MustCompile(`^\d{1,3}(\.\d{1,3}){3}$`)

// ClientIP is the caller's address as the audit log records it, or "" when AUDIT_IP is off or
// nothing header-shaped is there. CF-Connecting-IP comes first because a Cloudflare tunnel does
// not forward the client in X-Forwarded-For; then the first entry of X-Forwarded-For, then
// X-Real-IP, then the socket peer (which cannot be forged).
func ClientIP(r *web.Request) string {
	mode := auditIP()
	if mode == "off" || r == nil {
		return ""
	}
	raw := strings.TrimSpace(r.Header.Get("Cf-Connecting-Ip"))
	if raw == "" {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			raw = strings.TrimSpace(strings.Split(xff, ",")[0])
		}
	}
	if raw == "" {
		raw = strings.TrimSpace(r.Header.Get("X-Real-Ip"))
	}
	if raw == "" {
		raw = socketHost(r)
	}
	raw = strings.Trim(raw, "[]")
	ip := raw
	if len(ip) > 45 {
		ip = ip[:45]
	}
	if !ipShape.MatchString(ip) {
		return ""
	}
	if mode == "full" {
		return ip
	}
	if ipv4Shape.MatchString(ip) {
		return ip[:strings.LastIndexByte(ip, '.')] + ".0/24"
	}
	var groups []string
	for _, g := range strings.Split(ip, ":") {
		if g != "" {
			groups = append(groups, g)
		}
	}
	if len(groups) > 3 {
		groups = groups[:3]
	}
	if len(groups) == 0 {
		return ""
	}
	return strings.Join(groups, ":") + "::/48"
}

// socketHost is req.socket.remoteAddress: the peer without its port, IPv4-mapped form unwrapped.
func socketHost(r *web.Request) string {
	host := r.RemoteAddr
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return strings.TrimPrefix(strings.Trim(host, "[]"), "::ffff:")
}

// AuditLines is the audit file as records, torn or unparseable lines dropped.
func AuditLines() []core.Obj {
	raw, err := os.ReadFile(auditFile())
	if err != nil {
		return nil
	}
	rows := []core.Obj{}
	for _, line := range strings.Split(string(raw), "\n") {
		if line == "" {
			continue
		}
		var v any
		if core.Unmarshal([]byte(line), &v) != nil {
			continue
		}
		if r, ok := v.(core.Obj); ok && core.Truthy(r["id"]) && core.Truthy(r["ev"]) {
			rows = append(rows, r)
		}
	}
	return rows
}

// AuditKeep is the retention cap, not an archive: age first, then the newest AUDIT_MAX of what is
// left.
func AuditKeep(rows []core.Obj) []core.Obj {
	out := rows
	if days := auditDays(); days > 0 {
		cut := core.NowMs() - days*86400000
		kept := make([]core.Obj, 0, len(out))
		for _, r := range out {
			if core.Num(r, "ts") >= cut {
				kept = append(kept, r)
			}
		}
		out = kept
	}
	if max := auditMax(); max > 0 && float64(len(out)) > max {
		out = out[len(out)-int(max):]
	}
	return out
}

// CompactAudit rewrites the log with only what retention keeps, and seeds auditSeq/auditCount.
func CompactAudit() {
	rows := AuditLines()
	for _, r := range rows {
		if id := int(core.Num(r, "id")); id > auditSeq {
			auditSeq = id
		}
	}
	keep := AuditKeep(rows)
	auditCount = len(keep)
	if len(keep) == len(rows) {
		return
	}
	var b strings.Builder
	for _, r := range keep {
		line, err := core.Marshal(r)
		if err != nil {
			continue
		}
		b.Write(line)
		b.WriteByte('\n')
	}
	if err := core.AtomicWrite(auditFile(), []byte(b.String()), 0); err != nil {
		log.Printf("audit compact failed %v", err)
	}
}

// Audit appends one event. Never throws: a log that cannot be written must not break signing in.
// f reads like the JS object: ok (default true), user or uid+name, target, msg, act.
func Audit(r *web.Request, ev string, f core.Obj) {
	if !auditOn() {
		return
	}
	auditSeq++
	rec := core.Obj{"id": float64(auditSeq), "ts": core.NowMs(), "ev": ev, "ok": true}
	if ok, isBool := f["ok"].(bool); isBool && !ok {
		rec["ok"] = false
	}
	if user := core.Sub(f, "user"); user != nil {
		if id := core.Str(user, "id"); id != "" {
			rec["uid"] = id
		}
		rec["name"] = clip(core.Text(user["name"]), 40)
	} else {
		if uid := core.Str(f, "uid"); uid != "" {
			rec["uid"] = uid
		}
		if name := core.Text(f["name"]); name != "" {
			rec["name"] = clip(name, 40)
		}
	}
	if target := core.Sub(f, "target"); target != nil {
		if id := core.Str(target, "id"); id != "" {
			rec["tgt"] = id
		}
		rec["tname"] = clip(core.Text(target["name"]), 40)
	}
	if core.Truthy(f["msg"]) {
		rec["msg"] = clip(core.Text(f["msg"]), 120)
	}
	// What a failed proof of ownership was guarding (proveOwner): 'email', 'passkey-add'.
	if core.Truthy(f["act"]) {
		rec["act"] = clip(core.Text(f["act"]), 40)
	}
	if ip := ClientIP(r); ip != "" {
		rec["ip"] = ip
	}
	line, err := core.Marshal(rec)
	if err != nil {
		return
	}
	fh, err := os.OpenFile(auditFile(), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		log.Printf("audit write failed %v", err)
		return
	}
	if _, err := fh.Write(append(line, '\n')); err != nil {
		_ = fh.Close()
		log.Printf("audit write failed %v", err)
		return
	}
	if err := fh.Close(); err != nil {
		log.Printf("audit write failed %v", err)
		return
	}
	// Amortized: a 5000-event cap rewrites the file once per ~1250 events.
	if max := auditMax(); max > 0 {
		auditCount++
		if float64(auditCount) > max*1.25 {
			CompactAudit()
		}
	}
}

// clip is String(v).slice(0, n) for the names, messages and acts the log carries.
func clip(s string, n int) string { return core.JSSlice(s, n) }

// AuditRetention is AUDIT_MAX and AUDIT_DAYS as the admin settings show them (0 = no cap).
func AuditRetention() (max, days float64) { return auditMax(), auditDays() }

// AuditIPMode is AUDIT_IP: "full", "net" or "off".
func AuditIPMode() string { return auditIP() }

// ClearAudit deletes the log and resets its count. auditSeq stays, so a clear leaves a gap in the ids.
func ClearAudit() {
	_ = os.Remove(auditFile()) // nothing logged yet is the usual case
	auditCount = 0
}
