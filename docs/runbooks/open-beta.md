# Hosted open beta

Use this runbook to open the f-motion.com studio to a capped number of sign-ups
without invite codes. Default hosted behavior stays invite-only until you change
configuration.

## What the flag does

| Variable | Role | Default |
| --- | --- | --- |
| `FENGINE_ACCESS_MODE` | `invite_only` (private demo) or `open_beta` (capped sign-up) | `invite_only` on Hetzner |
| `FENGINE_OPEN_BETA_MAX_USERS` | Maximum `User` rows for non-allowlisted sign-ups in `open_beta` | `50` |
| `FENGINE_ALLOWED_USER_IDS` | Optional comma-separated Supabase Auth UUIDs; always admitted in `open_beta`, required in `invite_only` | unset in `open_beta` |
| `FENGINE_FREE_RENDER_UNITS` | One-time free host render balance per account (preview costs 1, final costs 2) | `25` |

In `open_beta`, verified JWT subjects pass `assertOwnerAdmitted`. The API
creates a `User` row only while `count("User")` is below
`FENGINE_OPEN_BETA_MAX_USERS`, except allowlisted UUIDs always get a row. A
refused sign-up returns the same HTTP 403 `{ type: "forbidden" }` as an uninvited
account in `invite_only` (no "beta full" leak). Total host render spend is
bounded by `FENGINE_OPEN_BETA_MAX_USERS` times `FENGINE_FREE_RENDER_UNITS`
(1250 units at defaults, about 625 preview renders or 312 final reels if every
seat uses the full grant).

FAL generation, Kokoro speech, and Pexels stock stay **bring your own key**.
The hosted API rejects shared `FAL_KEY` / `PEXELS_API_KEY` at startup. Partner
import is unchanged.

## Turn on

1. Ship a release that includes migration
   `20261224210000_usage_report_views` (`npx prisma migrate deploy` on the
   hosted database).
2. In Supabase: **Authentication → Providers → Email**, enable **Allow new
   users to sign up** so magic links work for new emails.
3. On the Hetzner VPS, edit `deploy/hetzner/.env`:
   - `FENGINE_ACCESS_MODE=open_beta`
   - Optional: `FENGINE_OPEN_BETA_MAX_USERS=50`
   - Optional: `FENGINE_ALLOWED_USER_IDS=` for operator seats that bypass the cap
4. Restart **only the API** container (`docker compose restart api` in
   `deploy/hetzner`).
5. Smoke test with a fresh email: sign in, run one preview render, then
   `GET /api/me/usage` should show balance **24** (25 minus one preview).

## Turn off

1. Set `FENGINE_ACCESS_MODE=invite_only` and a non-empty
   `FENGINE_ALLOWED_USER_IDS` in `deploy/hetzner/.env`.
2. Disable new sign-ups in Supabase Email provider.
3. Restart the API. No code rollback required.

Existing `User` rows and balances stay as they are.

## Weekly report

Operator SQL against the hosted Postgres session URL (not the Data API):

```sql
SELECT * FROM fmotion_report.weekly_summary
ORDER BY week_start DESC
LIMIT 8;
```

| Column | Meaning |
| --- | --- |
| `week_start` | Monday (UTC) of the ISO week |
| `active_users` | Distinct owners with at least one preview or final render that week |
| `new_users` | Owners whose first `UsageLedger` row (free grant at sign-up) falls in that week |
| `returning_users` | Active users whose first ledger week is before this week |
| `retained_users` | Active this week and also active the previous week |
| `reels` | Count of `render_final` ledger rows that week |
| `previews` | Count of `render_preview` ledger rows that week |
| `reels_per_active_user` | `reels` / `active_users`, two decimal places |
| `return_rate` | `returning_users` / `active_users`, two decimal places |

Hard-deleted users cascade away from `UsageLedger`, so they drop out of the report.