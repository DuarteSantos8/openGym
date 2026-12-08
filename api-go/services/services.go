// Package services holds the instance's shared objects that server.js builds once at load and
// hands to its route modules (server.js ~216-226, ~2389-2395, ~2426): the org store, the sharing
// log, the permissions check, the budgets, the trainer notifier and the nutrition source. They are
// built in core.OnStart; route packages read them from here.
package services

import (
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"app/core"
	"app/library"
	"app/nutrition"
	"app/orgstore"
	"app/permissions"
	"app/platform"
	"app/ratelimit"
	"app/scopes"
	"app/sharelog"
	"app/trainernotify"
)

var (
	Org       *orgstore.Store
	ShareLog  *sharelog.Log
	Perms     *permissions.Permissions
	Budgets   *ratelimit.Budgets
	CodeGuard ratelimit.CodeGuard
	Notify    *trainernotify.Notify
	Nutrition nutrition.Source

	// SendPush is server.js sendPush; the push package sets it. It runs on the notifier's own
	// goroutine, so it takes core.Mu itself for anything shared. nil sends nothing.
	SendPush func(uid string, payload core.Obj) error
)

func init() {
	core.OnStart(start)
	// removeAccount: their grants, consents and roles go, their sharing log with them, and as a
	// trainer their name leaves the logs of the members they worked with.
	core.OnRemoveUser(func(uid string) {
		if Org == nil { // not booted (a unit test calling RemoveAccount): nothing of theirs is held
			return
		}
		members, err := Org.RemoveUser(uid)
		if err != nil {
			core.LogError("org: could not remove "+uid, err)
			return
		}
		ShareLog.Remove(uid)
		ShareLog.Anonymize(members, uid)
	})
}

func start() error {
	org, err := orgstore.Create(orgstore.Options{File: core.Path("org.json"), LeadMode: scopes.LeadModeOf(core.TrainersLead)})
	if err != nil {
		return err
	}
	Org = org
	ShareLog = sharelog.Create(sharelog.Options{Dir: core.Path("share"), KeepDays: shareLogDays(core.Env("SHARE_LOG_DAYS"))})
	platform.ShareLog = ShareLog
	Perms = permissions.CreatePermissions(permissions.Config{
		Org: Org, UserByID: core.UserByID, IsAdmin: core.IsAdmin, IsOwner: core.IsOwner,
		Flags: func() core.Obj {
			return core.Obj{"trainers": core.Trainers, "adminDataView": core.AdminDataView, "sharing": library.LibraryConfig().On}
		},
	})
	Budgets = ratelimit.NewBudgets(ratelimit.BudgetsOptions{})
	CodeGuard = ratelimit.NewCodeGuard(ratelimit.CodeGuardOptions{})
	// NUTRITION_URL is the operator's own instance (often on the same host); the JS fetches it
	// without the outbound guard, so this client has none either, only a timeout.
	Nutrition = nutrition.SourceFrom(core.Env, nutrition.Options{HTTP: &http.Client{Timeout: 15 * time.Second}})
	Notify = trainernotify.CreateNotify(trainernotify.Config{
		AddInbox: ShareLog.AddInbox,
		SendPush: func(uid string, p core.Obj) error {
			if SendPush == nil {
				return nil
			}
			return SendPush(uid, p)
		},
		// Called on the request's goroutine, holding core.Mu.
		LangOf: func(uid string) string {
			if l := core.Str(core.ReadStateCached(uid), "lang"); l != "" {
				return l
			}
			return "en"
		},
	})
	// Offers to stay with a trainer privately run out after 30 days even if nobody opens the app.
	if core.Trainers {
		go func() {
			for range time.Tick(time.Hour) {
				core.Locked(func() {
					if _, err := Org.ExpireOffers(); err != nil {
						core.LogError("org offers", err)
					}
				})
			}
		}()
	}
	return nil
}

// shareLogDays is Math.max(0, +(SHARE_LOG_DAYS || 365) || 0), with 0 (keep everything) as
// sharelog's -1.
func shareLogDays(raw string) int {
	if raw == "" {
		return 365
	}
	n, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || math.IsNaN(n) || n <= 0 {
		return -1
	}
	return int(n)
}
