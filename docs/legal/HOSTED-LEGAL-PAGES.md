# Legal pages of the hosted service

The privacy policy, terms of service and consumer health data policy of the hosted IronVane are in
`frontend/src/lib/cloud/legal-text.js`. The owner approved the wording on 2026-12-22: operator Soren
Sadr as an individual, accounts in the United States only, Delaware law, free at launch. **A lawyer has
not reviewed them, and they must not go live before that.**

## What decides whether they show

The build variable `VITE_LEGAL_EFFECTIVE`, in Cloud builds only:

| Value | Result |
|---|---|
| not set | No pages and no links. Production today. |
| `draft` | Pages and links, each page marked as not in force. For staging. A production release build refuses it. |
| a date, `2027-01-31` | Pages in force from that date. The build fails while a `[LAWYER: ...]` or `[CONFIRM: ...]` mark is left in the text. |

## Before they go live

1. A lawyer answers every `[LAWYER: ...]` mark. Outside the text, also: is a separate consent for health
   data needed at sign-up (the app has none), does the FTC Health Breach Notification Rule apply, and
   should a company run the service instead of a person?
2. The owner checks both `[CONFIRM: ...]` marks on the live server: IP logging (`AUDIT_IP`) is off, and
   member sharing and trainer access are off. Read on 2026-12-23: the live API has none of the settings that
   turn these on (`AUDIT_IP`, `LIBRARY`, `TRAINERS`), and all three are off by default. The marks stay in the text
   until its final edit. Look at the names once more on the release day, in Render > `ironvane-api` > Environment,
   along with any linked environment group.
3. Change the text, delete the marks, then set `PRODUCTION_LEGAL_EFFECTIVE` to the date
   ([CLOUDFLARE-RELEASES.md](../deployment/CLOUDFLARE-RELEASES.md)).

Before Pro goes on sale the terms need a section on price, renewal and refunds.

## Accounts in the United States only

Sign-up asks the person to say that they live in the United States. It is their own word: nothing looks
up an IP address, and the sign-in service itself does not check it.
