package trainernotify

// Telling a member what just happened between them and a trainer or a gym: a line in their inbox
// (the in-app notice on Home and in Trainer & gym) and a push notification to their devices, in
// their own language. A connection made or changed always says so: on a hijacked account it is how
// the owner finds out (design 8.4).

import "app/core"

// Config is createNotify's options: the inbox it writes to (the share log's AddInbox), the push
// sender (the push unit plugs in later) and the language each person reads.
type Config struct {
	AddInbox func(uid string, item core.Obj) core.Obj
	// SendPush runs on its own goroutine, never awaited like the JS promise: a push service that is
	// slow or down does not hold up the request. It must take core.Mu itself if it touches state.
	SendPush func(uid string, payload core.Obj) error
	LangOf   func(uid string) string
}

// Notify is a push and an inbox notice about a trainer or gym.
type Notify struct{ cfg Config }

// CreateNotify builds a Notify. Missing SendPush and LangOf take the JS defaults (send nothing,
// read English).
func CreateNotify(cfg Config) *Notify {
	if cfg.LangOf == nil {
		cfg.LangOf = func(string) string { return "en" }
	}
	return &Notify{cfg: cfg}
}

// Push sends the push for one notice kind. Never awaited: a push service that is slow or down
// does not hold up the request.
func (n *Notify) Push(uid, kind string, names []string, body any) {
	p := TrainerPush(n.cfg.LangOf(uid), kind, names, body)
	if p == nil || n.cfg.SendPush == nil {
		return
	}
	send := n.cfg.SendPush
	go func() {
		defer func() {
			if e := recover(); e != nil {
				core.LogError("trainer push", e)
			}
		}()
		if err := send(uid, p); err != nil {
			core.LogError("trainer push", err)
		}
	}()
}

// NoticeOpts is what a notice is about: `From` is who it is about ({ kind, id, name }).
type NoticeOpts struct {
	From    core.Obj
	Names   []string
	GrantID string
	Extra   core.Obj
}

// Notice writes the inbox notice and its push, and returns the stored row.
func (n *Notify) Notice(uid, kind string, o NoticeOpts) core.Obj {
	names := make(core.Arr, 0, len(o.Names))
	for _, s := range o.Names {
		names = append(names, jsSlice(s, 60))
	}
	item := core.Obj{"kind": "notice", "notice": kind, "names": names}
	if o.From != nil {
		item["from"] = o.From
	}
	if o.GrantID != "" {
		item["grantId"] = o.GrantID
	}
	for k, v := range o.Extra {
		item[k] = v
	}
	row := n.cfg.AddInbox(uid, item)
	n.Push(uid, kind, o.Names, nil)
	return row
}
