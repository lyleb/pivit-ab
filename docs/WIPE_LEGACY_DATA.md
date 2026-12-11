# Wipe legacy test data

This is a one-off clear-out of the live pivitlab database. Merging or deploying the code does not delete anything. The web process runs the wipe only when `PIVIT_WIPE_CONFIRM` is set to the exact value `wipe-2026-12-11`. A marker row records that this token has already run, so a later boot with the variable still set logs `legacy wipe skipped: already done` and leaves the rows alone.

The wipe is one transaction. If anything fails, it rolls back, logs `legacy wipe failed:`, and the site still boots. It does not call Stripe. Customers, cards and invoices in Stripe stay where they are. Only the copies stored in Postgres are removed.

## What stays

- The user `info@heclr.com` (platform admin, `is_superadmin`), unchanged.
- The original agency, the legacy account named **Heclr**, including its id.
- That user's Owner membership of Heclr.
- `schema_migrations`.
- `app_settings`, including the Stripe mode marker `stripe_mode`. The wipe adds `legacy_data_wipe`.
- `host_hit_exclusions`. Those rows are the seeded tester windows the host-hits screen reads. They are not customer data, and migration 000 will not insert them again.
- A session that is already his, on Heclr, with no view-as agency and no viewer id. Any other session is removed, including a view-as session.
- Sign-in codes (`login_tokens`) for `info@heclr.com`. Codes for every other address are removed. A code of his that pointed at an invite keeps working as a sign-in code; the invite itself is removed.

Heclr is left with no sites and no tests. These fields on that account are cleared: `stripe_customer_id`, `active_site_id`, `paid_plan` (back to false), `signals_enabled` (back to false), `archived_at`, and `checklist_dismissed_at`.

The next live test on Heclr is the free first test. Demo tests are removed as well, so none of them count as that first test.

## What is removed

Every row in these tables:

- `conclusion_approvals`, `conclusion_reports`, `review_requests`, `status_snapshots`
- `content_revisions`, `events`, `event_drops`, `test_traffic_audit`, `variants`, `experiments`
- `owner_notices`, `billing_adjustments`, `stripe_events`
- `signal_pageviews`, `signal_daily`
- `site_invite_sites`, `site_grants`, `access_requests`, `site_invites`, `account_invites`, `invite_codes`
- `goal_templates`, `host_hits`, `clients`, `rate_limits`, `audit_log`, `sites`

And every row except the ones listed above in:

- `login_tokens`, `session`, `memberships`, `users`, `accounts`

`audit_log` is emptied and then one new row is written: action `legacy_data_wipe`, for Heclr, by `info@heclr.com`. The detail holds the deleted counts.

The wipe refuses, deletes nothing, and does not write the marker when:

- `info@heclr.com` is missing or deleted
- more than one user matches that email
- that user is suspended
- that user is not a platform admin
- the legacy account is not named Heclr
- that user has no active Owner membership of Heclr

## Take a backup first

Railway Hobby Postgres has no backup you can restore from. The nightly job already uploads a `pg_dump` to Cloudflare R2. The steps below are the short version. Restore detail is in [BACKUPS.md](BACKUPS.md).

1. Open the `pivitlab-backup` service. Its cron is `0 3 * * *` (03:00 UTC) and its start command is `node scripts/backup.js`.
2. To take one now, redeploy `pivitlab-backup`. A deploy runs that command once. Do not set `PIVIT_WIPE_CONFIRM` on this service. It does not run the web server, so the variable would do nothing there, and it does not belong on it.
3. In that service's log, the success line starts with `Uploaded pivitlab-YYYYMMDD-HHMM.dump`. It includes the size and the sha256. It does not include the database URL or the R2 keys.
4. In the R2 bucket, confirm both objects: `pivitlab-YYYYMMDD-HHMM.dump` and `pivitlab-YYYYMMDD-HHMM.sha256`.

A machine that can reach Postgres can also write a local file, without uploading:

```bash
DATABASE_URL='postgres://…' BACKUP_DIR=/secure/off-host node scripts/backup.js --local
```

Do not restore that dump over the live database until you have read the wipe log. If you restore a pre-wipe backup while `PIVIT_WIPE_CONFIRM` is still set, the marker is not in that backup, and the next boot of the web service wipes the restored data. Remove the variable before any restore.

## Run the wipe

1. On the **web** service (the one whose start command is `npm start`), set `PIVIT_WIPE_CONFIRM` to `wipe-2026-12-11`. No spaces. Any other value, including a blank, deletes nothing.
2. Redeploy the web service. The site pauses while the wipe holds the tables, then the new process serves traffic.
3. Read the deploy log. A wipe that ran prints one `legacy wipe: deleted <table>=<count>` line per table, then the kept counts, then `legacy wipe done`.

```
legacy wipe: deleted experiments=12
legacy wipe: deleted sites=4
legacy wipe: deleted users=3
legacy wipe: deleted accounts=2
legacy wipe: cleared stripe_customer_id, active_site_id, paid_plan, signals_enabled, archived_at, checklist_dismissed_at on Heclr
legacy wipe: kept users=1 email=info@heclr.com
legacy wipe: kept accounts=1 name=Heclr
legacy wipe: kept memberships=1 role=owner
legacy wipe done
```

The counts are whatever was in the database. The line `legacy wipe skipped: already done` means this token has already run. `legacy wipe skipped: PIVIT_WIPE_CONFIRM does not match` means the value is not exact. `legacy wipe skipped: keeper user info@heclr.com was not found` (and the other keeper lines) means nothing was deleted. `legacy wipe failed:` means the transaction rolled back and nothing was deleted. Redeploy to try again. With the variable unset, the log says nothing about the wipe.

4. Remove `PIVIT_WIPE_CONFIRM` from the web service. Railway redeploys when a variable is removed. That boot does nothing, because the variable is gone. Leaving the variable set is safe only while this database still has the marker. Remove it anyway.

## After

Sign in with the owner backup login at `/owner`, or with a magic link to `info@heclr.com`. Heclr has no sites and no tests. Add a site, then create a test. That test is the free first one.

Stripe still has any customer and card that were saved there. The database no longer stores the customer id or the card and invoice fields.
