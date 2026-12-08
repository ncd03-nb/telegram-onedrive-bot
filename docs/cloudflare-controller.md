# Cloudflare controllers and Actions workers

The copy and payload controllers run in separate Cloudflare accounts, each with its own SQLite Durable Object. Docker and Render controller leases remain retired.

| Controller | Origin | Deployment config |
| --- | --- | --- |
| Copy | `https://telegram-bot-failover.der-templates.workers.dev` | `cloudflare-failover/wrangler.jsonc` |
| Payload | `https://telegram-payload-bot.nothingsvn-payload.workers.dev` | `cloudflare-failover/wrangler.payload.jsonc` |

Deploy with credentials for the account pinned in the selected config. Copy uses only the `onedrive` entry in `BOTS_CONFIG` and `ONEDRIVE_CREDENTIALS`; payload uses only `payload` and `PAYLOAD_CREDENTIALS`. The payload repository's `HUB_URL` Actions variable points to its own origin. The copy host forwards completion callbacks from older payload runs to the new host; it does not open or process the retired payload Durable Object. Existing copy Index Links retain their origin.

Cloudflare handles commands, ownership checks, job state, Actions dispatch and reconciliation, output links and OneDrive's guarded 12-hour deletion. Payload metadata scans use `scan.yml`; extraction uses `extract.yml`. Copying to OneDrive uses `copy.yml`. File bytes and image decompression run on GitHub-hosted runners.

Actions update the existing Telegram progress message approximately every two seconds when progress changes, with a ten-second heartbeat during unchanged progress. Telegram's `retry_after` is respected. Completed multi-partition jobs produce one ZIP, one result message, ROM version and member names. Reply/topic identity is preserved.

Each long-running request uses one separately updated progress message, without replying to the user command. Completion sends one result message replying to the original command in its topic. Scan headers and partition lists are combined in that result; long lists use owner-checked inline pagination on the result message. The controller persists the result message ID so notification retries edit it instead of sending another result. Actions leave final result delivery to the Cloudflare controller. Webhooks accept `message` and `callback_query`; updates and completion callbacks remain deduplicated.

The repositories may be public. Job inputs and result artifacts use AES-256-GCM with a fresh 12-byte nonce and task ID as authenticated associated data. The key is derived from the bot token with a separate HMAC purpose. Public logs and artifacts expose the random job ID and status; source URLs, Telegram identities and download capabilities remain encrypted. Bot/OAuth/GitHub credentials remain in Cloudflare/GitHub secrets and ignored local config files.

## Migration

The steps below describe the original Docker-to-Cloudflare import. Do not repeat them on an initialized production object. For an account move, temporarily enable the migration secret on both hosts, freeze the source through authenticated `/api/<bot>/migration`, export its complete `meta/events/cloud_jobs/cloud_scans` snapshot, import into an empty target, and compare the exported snapshots before resuming. Migration calls require both the normal host bearer key and `X-Storage-Token: Bearer <migration secret>`. Failed imports roll back; initialized targets reject replacement. Switch Telegram without dropping pending updates and change Actions `HUB_URL`, then resume the target and remove migration secrets. Keep the old object frozen as a recovery backup.

1. Back up each live database through its Docker container. Prepare Worker credentials using `python scripts/prepare_cloudflare.py --payload <payload repo>`; never commit the resulting private file.
2. Deploy copy with `wrangler deploy --secrets-file ../config/cloudflare-controller-secrets.json`, and payload with `wrangler deploy --config wrangler.payload.jsonc --secrets-file ../config/cloudflare-payload-secrets.json`, each authenticated to the pinned account. Existing controllers continue until staged.
3. Call `python scripts/failover_control.py prepare --bot <onedrive|payload>` to block replacement legacy leases. Stop each existing Docker controller, which saves its final snapshot and releases its lease.
4. Call `python scripts/failover_control.py activate --bot <bot> [--repo <payload repo>]`. Import jobs, scans and output links without changing OneDrive expiry or original deletion eTag. Compare authenticated `audit` with the local pre-migration backup.
5. Set the OneDrive repo variable `DOWNLOAD_BASE_URL` to the Worker origin. New links use `/0:/<capability>/<filename>`. `/link` refreshes the direct link and returns the Cloudflare Index Link.
6. Stop the old Render services after real command and Actions tests pass. Keep their repositories/config backups for recovery; do not automatically reset Durable Object storage or restart obsolete pollers.

The controller commits dispatch intent before calling GitHub. A network-ambiguous dispatch is reconciled by its unique run name instead of being repeated. The final workflow step sends encrypted result metadata to Cloudflare after artifact storage. Native alarms also check outstanding workflows, so build failures and missing callbacks can be recovered. Notification retries are stored separately from successful uploads.

The OneDrive Index endpoint returns a redirect to the current preauthenticated download URL; file bytes are served by OneDrive. File ID, size, content tag, signature and expiry are verified. Deletion uses the original eTag with `If-Match`, protecting files that were moved, replaced or edited. Payload output files keep the previous no-automatic-deletion policy.

Workers and Durable Objects remain subject to their free quotas, and GitHub Actions remains subject to runner availability and service policy. Controller migration does not increase CDN or Drive upload bandwidth.

## Archive copy destination

The OneDrive bot now pins `storage=archive` on newly accepted jobs and dispatches `archive-copy.yml`. Payload extraction still uses Google Drive. Existing jobs without this marker continue using `copy.yml` and Microsoft Graph, including their original eTag deletion guard.

Archive credentials are stored as `IA_ACCESS_KEY`/`IA_SECRET_KEY` Actions secrets and inside the private `ONEDRIVE_CREDENTIALS` Worker secret for scheduled cleanup. `storage_backend=archive` controls admission; changing it does not move old jobs. Source URLs and result records still use encrypted envelopes. Archive bytes are public and the bot must only receive content intended for public sharing.

The Archive runner spools a size-bounded source on the runner, validates its source MD5 when available, uploads 8 parts concurrently with 16 MiB parts, then waits for Archive metadata size/MD5 and a public Range read. Small files use one checksum-verified PUT. The completion identity is saved before waiting for ingestion so cancellation or delayed ingestion does not discard the cleanup record.

Index URLs keep the same signed Worker route and redirect to canonical `archive.org/download/<item>/<name>` URLs. `/link`, `/dl`, `/find`, and final replies select the backend saved on the job. Metadata/checksum is checked before returning links. Public direct Archive links are not revoked by Index expiry. At 12 hours the controller validates original item/name/size/MD5, submits a file deletion without an old-version backup, and polls until metadata confirms removal. Archive's asynchronous processing can delay actual deletion; never promise exact expiry of the public direct URL.
