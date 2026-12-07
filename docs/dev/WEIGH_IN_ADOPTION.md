# Adding a guest copy's weigh-ins to an account

When someone signs in on a device that holds data from before the sign-in (a guest copy), the app
asks whether to add it to the profile ("Add them") or to keep the profile as it is. This note is
the rule set for body weight in that step. Workouts, routines and custom exercises are whole
entries and follow the simpler rule in `localExtras`; a day of weigh-ins holds several readings,
each with its own id, time and edit stamp, and needs more care.

The code is `adoptWeighIns` and `localExtras` in `frontend/src/lib/sync-merge.js`, with the
reading helpers in `frontend/src/lib/weigh-ins.js`. The tests are in `sync-merge.test.js` under
"weigh-in adoption".

## Terms

- **Account**: the profile as the server has it. It is the truth for anything it knows about.
- **Guest copy**: what the device held when the sign-in began. It can be older than the account
  in places (it is restored when the device signs out) and newer in others (readings logged while
  signed out).
- **Reading**: one weigh-in, `{ id, at, w, t }`. `t` is when it was last edited.
- **Removal record**: what says a reading was removed. Three kinds exist:
  1. `day.gone[id]`, on a day that still has other readings.
  2. `deleted.bodyweight[day]`, for a day removed whole. It becomes a negative "added back"
     stamp when the day is logged again.
  3. `deleted.bodyweight['day#id']`, per reading, written when a day is removed whole. New with
     this change. It survives the day being logged again, and Undo, a re-import or a restored
     backup turn it into an "added back" stamp.

## Rules

1. **Adding only adds.** No reading leaves the account because the guest copy lacks it or had
   removed it. The guest copy's own removals stay on the guest copy.
2. **What the account removed stays removed.** A guest reading is left out when the account has a
   removal record for it that is at least as late as the reading's last edit. A reading edited on
   the guest copy after the account removed it counts as new.
3. **What the account never had is added.** A guest reading with no removal record on the account
   is added to its day, whatever else happened to that date on the account. If the account had
   removed the whole day, the day comes back and is stamped as added back.
4. **No reading changes unless its own copy is newer.** Where both hold the same reading id, the
   one edited later is kept. A reading is never rewritten from a day's summary weight.
5. **The question matches the result.** The sign-in question counts a day only when adding would
   add or change at least one reading on it. It is computed by the same function that does the
   adding.
6. **A deliberate add-back wins.** Undo, logging the same reading again, re-importing a file and
   restoring a backup reverse the removal record of every reading they bring back.
7. **Only sign-in adoption follows rules 1 to 5.** Merging a backup into a profile and syncing two
   devices of one account are merges between copies of the same account: both copies' removals
   hold there. `mergeStates` takes `adopt: true` from the sign-in callers only.

## Days removed before per-reading records existed

A day removed whole by an older version has only the day's stamp. For such a day the earlier rule
stays: the guest day is added if it was touched after the removal, and left out otherwise. A day
counts as "has per-reading records" when any `day#id` key exists for it.

## Why adoption works on readings, not days

Merging two copies of a day (`mergeDay`) joins both copies' readings and removals and then settles
the day. That is right for two devices of one account. For adoption it is not: leaving out the
guest's removals after the fact leaves the guest day with a "last touched" time its readings do not
explain, and `absorbLegacyEdit` reads exactly that as an edit made by an older version of the app
and writes the day's summary weight over a reading. An earlier attempt patched this case by case
and each patch broke another case (PR 212 has the history). Adoption therefore never merges days.
It walks the guest copy's readings and puts each one that passes rule 2 into the account's day
(`putReading`), which settles the day from its own readings.

## Cases the tests cover

Each came out of review of the earlier attempt.

1. A second guest reading at the same weight as the account's is counted and added.
2. A reading the guest copy removed is still on the account after adding.
3. The account removed a day's only reading and logged another; the guest's stale copy of the old
   one is neither offered nor added. A reading the guest logged that day on its own still is.
4. The guest copy removed its first reading of a day; the account's first reading keeps its weight.
5. A restored backup that holds a reading removed with its day brings it back for good.
6. Guest copy and account read the day's value differently (last against first): no weight changes.
7. A backup merged into a profile keeps the profile's own removals.
8. The account cleared a date after the guest logged there; the guest's own reading is kept.
9. The account removed a day's readings one by one; none of them comes back.
10. The account removed a day; the guest had added its own reading there and removed another: the
    guest's own reading is added, the removed ones are not.
11. A reading removed with its day and imported again into the day as it is now stays.
