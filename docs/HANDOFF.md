# Handoff — where things stand

The page to read first when you pick this repo up after someone else — human or
agent. It records **current state and what is waiting on whom**; the reasoning
lives in the documents it links. Update it at the end of a working session
that changes either.

_Last updated: 2026-12-28 · release **v2.25.2** · the hosted trial closed 2026-12-14; its data is deleted 2027-01-13._

---

## The hosted trial ended on Mon 14 Dec 2026, 12:00 UTC

Operator decision, 2026-11-13 (`KNOWN_ISSUES §0bc`). The reference instance at
`brain.autobahn.bot` is closed; all accounts and data, backups included, are
deleted on **13 Jan 2027**. Users are pointed at running their own Brain.
Runbook: [`SUNSET.md`](./SUNSET.md).

| When | What | Who |
|---|---|---|
| 2026-11-13 ✅ | v2.25.0 live with `SERVICE_SUNSET_AT=2026-12-14T12:00:00Z`, `SERVICE_SUNSET_KIND=trial`, `SERVICE_SUNSET_DELETE_AT=2027-01-13T12:00:00Z`: banner, no new accounts, `serviceNotice` on MCP, Settings → Your data | agent |
| 2026-11-13 07:38 UTC ✅ | Announcement email: dry run read first (14 due, 2 without a mail host), then `send` — 14 accepted by Resend: **12 delivered, 2 hard bounces** (the worker's "0 failed" meant accepted, `§0bc`) | agent |
| 2026-11-13 11:00 UTC | First `sunset.sh responses`: 0 of 14 downloaded, 0 of 14 used MCP since — the last MCP use by anyone was 2026-11-03, the day the certificate expired | agent |
| 2026-11-28 22:12 UTC ✅ | The four steps refused to the agent: MCP certificate renewed (to 2027-02-26) and the renewal job pointed at `certbot -q renew` (dry run passes for both certificates); close timer installed; `BRAIN_MCP_URL` set (the daily check now reads MCP — green); v2.25.0 and v2.25.1 published | operator; verified by the agent |
| 2026-11-28 ✅ | **No account holds a working MCP token** — all expired (90-day default), the three most recent on 2026-11-13. The MCP notice reaches nobody; email and the banner do. `sunset.sh responses` now shows each account's token state (`§0bc` follow-up) | agent |
| 2026-12-01 06:31 UTC ✅ | Personal notes to the two accounts that used MCP recently (their tokens expired 11-13; what they hold, how to download) — sent from the operator's Gmail at the operator's request; links written without `https://`, because the Gmail connector rewrites them into redirects that expire in 24 h (`§0bc`) | agent |
| 2026-12-01 17:15 UTC ✅ | **v2.25.2 live (web only).** A signed-out click on an emailed `/settings/data` link now returns to `/settings/data` after sign-in instead of Tokens, before the 12-07 reminder. Checked on the live site with a throwaway account, down to "Download JSON" (`§0bc`) | agent |
| after each email stage | `./scripts/sunset.sh responses` — delivery per notice, downloads, MCP use; replies are in the `EMAIL_REPLY_TO` mailbox, which the script cannot read | operator |
| 2026-12-07 12:05 UTC ✅ | 7-day reminder email: 14 sent, **12 delivered, 2 `suppressed`** (the two announcement bounces) | worker, automatic |
| 2026-12-07 19:00 UTC ✅ | `sunset.sh responses`: still **0 of 14 downloaded**. In the 7 h after delivery, nobody reached sign-in or Your data; apart from crawlers, 5 requests reached `/` and went no further (access log, aggregate). Every recipient can get in, but the 2 delivered recipients without a password can only do it through Forgot password, and the email does not say so (`§0bc`) | agent |
| 2026-12-08 21:00 UTC ✅ | No replies (operator). Found that `hello@autobahn.bot` does not reach the operator's Gmail, so notice replies are unread. The no-password path (Forgot password → sign in → Your data) was walked live with a throwaway account, 11/11, and cleaned up. A note to the one no-password recipient who holds data is drafted and waits for the operator to send it (`§0bc`) | agent; send: operator |
| 2026-12-13 12:05 UTC ✅ | 1-day reminder email: 14 sent, **12 delivered, 2 `suppressed`** | worker, automatic |
| 2026-12-14 12:00 UTC ✅ | **Closed by the timer.** Final dump `final-202612141200.dump` (2.4 MB), deploy stack stopped, both loopback ports 410 by 12:00:04; every public path on both hostnames answers 410 | systemd timer; checked by the agent 12-15 |
| 2026-12-15 ✅ | Final tally: **0 of 14 downloaded** over the whole notice period. Nothing reached Your data or signed in on the last day (access log, aggregate). An Antigravity MCP client began retrying every 5 min on 12-15 and gets the closure message. `responses` now reads the final dump after close; `sunset.sh export <email>` answers a late data request (`§0bc`). The waiting draft is rewritten for after the closure | agent |
| 2026-12-17 ✅ | Claude Code and the TypeScript SDK client checked to show the whole closure sentence. The late-request export (`sunset.sh export`) has a test suite. `purge --print` lists unattached Postgres volumes: 12 old test databases, none holding a real account (#322, `§0bc`) | agent |
| 2026-12-19 ✅ | Still no replies, draft unsent, closure healthy (both ports 410, daily check green). **Someone still works with Brain configured in Antigravity:** 18 requests on 12-17 evening and 110 on 12-19 (13:50–20:06 UTC), at a person's working rhythm. Each gets the closure sentence; nothing identifies the account (`§0bc`) | agent |
| 2026-12-21 13:11 UTC ✅ | No replies, draft unsent, closure healthy. No Antigravity request since 12-19 20:06 UTC; 12-20 was a Sunday, so this does not yet show the server was removed. **Dependabot had skipped every package with a newer major:** Sentry sat at 10.51.0 behind 11 advisories. Majors are now ignored by the bot and decided by hand. Sentry 10.78.2 and Vite 7.3.8 were upgraded, so `pnpm audit` is down to the known `effect` finding, and Sentry delivery was checked against a local listener (#324, `§0bd`). The first group PR after the change (#325) carried the stuck openai and redis minors, and Dependabot closed #297. An SDK probe for #325 found that **a stopped Oracle answer was free under the daily cost cap**. Fixed: an abort after the provider call is charged at least the reservation (`§0be`) | agent |
| 2026-12-28 17:21 UTC ✅ | No replies, draft unsent, closure healthy (both ports 410, daily check green). **Correction: the Antigravity traffic was not a user in need.** At least its last session (12-23 evening) was the operator's own; nothing since then (`§0bc`). #325 and #326 merged. The first test that runs the worker found two defects, both fixed: a session marked `failed` one attempt early, and repeat extractions missing from `MAX_KEA_EXTRACTIONS_PER_DAY`. No trace of harm in the final dump (`§0bf`) | agent |
| 2026-12-14 → 2027-01-13 | Late data requests reach the closure page's contact, `hello@autobahn.bot`: answer with `./scripts/sunset.sh export <email>` and send the two files to the address the account holds | operator |
| from 2027-01-13 | `scripts/sunset.sh purge` at a terminal, then the after-purge checklist (`SUNSET.md §6`) — revoke the LLM, Resend and GitHub OAuth keys | operator only |

`sunset.sh reopen` undoes `close` (before purge). `sunset.sh unschedule`
cancels the timer.

## Current state

| | |
|---|---|
| Released | **v2.25.2** (2026-12-01): sign-in from a `/settings/*` link returns to that page; cross-spawn override (`§0bc`). **v2.25.1** (2026-11-13): `sunset.sh responses` (follow the users' response), a certificates-and-MCP job in `prod-drift`, the import result reworded (`§0bc` follow-up). **v2.25.0** (2026-11-13): service sunset — banner, closed signups, `serviceNotice` on every MCP response, notice emails, Settings → Your data (export + import), `scripts/sunset.sh` closure tooling (`§0bc`). v2.24.0 (2026-10-13): signup confirmation, CI coverage (`§0bb`). |
| Runtime | Node 24 (`node:24-bookworm-slim`) in every image and in CI |
| Deployed | **Closed since 2026-12-14 12:00 UTC.** The `brain-sunset` closure server answers 410 on the loopback ports the stack used; the `deploy` containers are stopped and their volumes kept until purge. Last running versions: `web` v2.25.2, `mcp-server` and `worker` v2.25.0. `sunset.sh reopen` restarts them. Certificates run to 2027-02-26 (MCP) and 2027-03-05 (web) |
| Schema | latest migration `20261013190000_email_confirm` — v2.25.0 adds none |
| Dependencies | **Post-closure batch merged 2026-12-15:** the production group #312 (pg-boss 12.41, Prisma client 7.10.1, Next 16.5.1, React 19.3.1, …), the development group #316 (#295 rebased on #312, with the lockfile held to Dependabot's resolved versions; the Prisma CLI matches the client again) plus dompurify 3.5.1, and vitest 5.1.2 #317 (supersedes #298; `magic-string` held at 1.4.5 because 1.5.0 was hours old). `pnpm audit --prod`: **0 critical, 1 high**. The high is `effect` 3.20.0, pinned by `@prisma/config` 7.10.1 (the Prisma CLI's config loader): not reachable at runtime, since the generated client does not import it and no app code does. cross-spawn stays overridden to 7.1.2. mermaid 12.4.1 (supersedes #296, 2026-12-16) after a browser check of all 5 tutorial diagrams: it also fixes tutorial 04's token lifecycle, which mermaid 11 drew clipped and with a loop missing. Not done: TypeScript 7 (was #297), **blocked upstream**: typescript-eslint 8.76 supports `typescript <6.1`, and its native-compiler path needs TS 7.1 (RC as of 2026-12-16). Retry when typescript-eslint supports a stable 7.1 (still `<6.1` in 8.76.0 on 2026-12-21, with TypeScript 7.1.2 stable). **2026-12-21:** Sentry 10.78.2 and Vite 7.3.8, by hand. Both had been skipped by Dependabot because each has a newer major. That clears the 11 moderate advisories and the dev-only Vite critical, leaving only `effect`. Dependabot now ignores majors (security updates excepted), and closed #297; the condition above still holds. Majors waiting for a decision: TypeScript 7, Sentry 11, Vite 8, openai 7, redis 6, `@types/node` 26, `globals` 17, `@anthropic-ai/sdk` 1.x, mermaid 13. **2026-12-28:** #325 (production group: Anthropic SDK 0.137, openai 6.49, redis 5.12.5, pg-boss 12.43, Next 16.5.3, MCP SDK 1.32.3) and #326 (development group: `@types/node` 25.9.13, turbo, eslint, typescript-eslint 8.77, Playwright 1.66.1) merged; in #326 five fresh releases were held back by a commit on the PR (`§0bf`). `mysql2` and `es-toolkit` overridden for two new high advisories, so `pnpm audit` (dev included) shows only `effect`. typescript-eslint 8.78.0 still requires `typescript <6.1`, so TypeScript 7 stays blocked. **Hand-merging two Dependabot lockfiles re-resolves to the newest patch releases:** pin to the versions Dependabot resolved, then restore the carets (`§0bc`). |
| CI | 8 checks, all required ones green on `main`. CodeRabbit is advisory (`AGENTS.md`). The jobs pull `pgvector/pgvector:pg16` from Docker Hub anonymously. On 2026-12-16 Docker Hub refused some runners (`429` / "too many failed login attempts"), so jobs failed before any test ran. Read the log before debugging: a re-run some minutes later passed. Docker Hub credentials on the service container (`credentials:` in the workflow, plus two repository secrets) would end this. |
| Host disk | 64 % used, 27 GB free (2026-12-15), down from 74 % on 12-07 as the other project on the machine cleared its files. No longer pressing. Brain's own images (`deploy-*:rollback-*`) go with the after-purge cleanup; the build cache is shared with that project, so it is not pruned from here. Keep the final dump until purge. |

What each release fixed, and how it was verified on the live instance:
[`KNOWN_ISSUES.md §0ay`](./KNOWN_ISSUES.md) (v2.21.x, sixteen "switch that did
nothing" defects), [`§0az`](./KNOWN_ISSUES.md) (v2.22.0) and
[`§0ba`](./KNOWN_ISSUES.md) (v2.23.0/v2.23.1 — every retire case, the
teammate ones included, verified on the live instance by 2026-10-13) and
[`§0bb`](./KNOWN_ISSUES.md) (v2.24.0).

## Waiting on the operator

These cannot be done from the repo:

0. **Until 2027-01-13: make `hello@autobahn.bot` reach you.** The closure
   page names it as the contact for late data requests. It does **not**
   reach the operator's Gmail: all three notices the admin account received
   there (11-13, 12-07, 12-13) were `delivered` by Resend, and none is in
   Gmail, spam and trash included (`§0bc`). So replies to the notice emails
   went somewhere unread, and a late request sent there now would too. In
   the Cloudflare dashboard, open autobahn.bot → Email → Email Routing:
   - **Routing rules:** the rule for `hello@` (or the catch-all) and its
     destination;
   - **Destination addresses:** whether that destination is verified;
   - **Activity log:** what happened to the 12-07 12:05 UTC message
     (forwarded, dropped or rejected).

   Point it at an inbox you read, and look at what already arrived there
   since 11-13. (Until 12-28 this page called it more urgent because of a
   user working in Antigravity; that was wrong, see below. Replies to the
   personal notes come to the operator's Gmail; there are none.)
   The agent's own Brain token also expired (2026-11-07); a new one is only
   worth making if this session's learnings should reach a Brain that is
   deleted on 2027-01-13 (`§0bc`).
   **Remove `brain` from your MCP clients.** Antigravity still has it
   configured on your computer and on this host
   (`~/.gemini/config/mcp_config.json`), and Claude Code has it too
   (`claude mcp remove brain`). Every start of either asks the closed server
   and gets a 410.
   **Send the rewritten draft (sunset), or delete it.** It goes to the one
   delivered recipient without a password who holds data (10 knowledge
   items). It was never sent, and its old steps led to a site that closed on
   12-14. Since 12-15 it says the items are in the final backup until
   2027-01-13 and offers the two files on reply. It holds no links. On a
   reply: `./scripts/sunset.sh export <their address>` and attach both
   files. The harness refuses this send to the agent (`§0bc`).
   **From 2027-01-13: `./scripts/sunset.sh purge`** at a terminal (`--print`
   first), then the after-purge checklist (`SUNSET.md §6`). `--print` also
   lists 12 unattached Postgres volumes under "NOT deleted": test databases
   from April–December, checked on 2026-12-17 to hold no real account
   (`§0bc`). Remove them with `docker volume rm` once you have looked.
   **Consider turning on Dependabot alerts** (repository Settings → Code
   security). They are off, so a new advisory shows up only when someone
   runs `pnpm audit` (`§0bf`).
1. **Set `SENTRY_DSN`.** Error reporting is wired and verified (a DSN makes
   `web.sentry_init {enabled:true}` appear; compose delivers it to all three
   services), but no Sentry project exists yet. Create one, put the DSN in
   `.env`, then `./scripts/reload.sh web mcp-server worker`.
2. **An uptime monitor.** Partly covered since #304 (2026-11-13): the daily
   `prod-drift` workflow now also checks both certificates and MCP `/health`
   from outside and opens a `prod-health` issue (`CICD.md`); `BRAIN_MCP_URL`
   is set since 2026-11-28. Daily is slow for an outage; an external monitor
   with minute-level alerts is still the real fix.
3. **An off-host backup destination.** The nightly `backup` container works
   (03:00 UTC, 7 daily / 4 weekly / 6 monthly) but writes to the same disk as
   the database. Pick a remote (e.g. an S3-compatible bucket or a storage
   box), put its rclone config in `deploy/rclone.conf` and `BACKUP_REMOTE` in
   `.env`, and the agent can enable the `backup-replicate` profile.
Deferred by the operator (2026-10-13): items 1 and 3, and the native-speaker
review below. The GitGuardian incident is dismissed. Since the closure on
2026-12-14, items 1–3 apply only if the instance reopens. The closure page
still needs a valid certificate for as long as it is served (`SUNSET.md §6`).

## Open engineering work, in suggested order

| Item | Why | Where tracked |
|---|---|---|
| Native-speaker pass over the new TH/DE strings | v2.24.0 translated onboarding, tokens, settings and errors with AI-written copy; v2.25.0 adds the sunset banner, notice email, Your data page and closure page | `§1` (i18n row), `§0bc` |
| How other MCP clients display the closure server's 410 JSON-RPC error | Claude Code and the TypeScript SDK client show the whole sentence (checked 2026-12-17). Antigravity 1.5.31 retried every 5 min for 17 h (12-15 09:25 → 12-16 02:53 UTC), and versions 2.40/2.42 kept arriving until 12-23 21:51 UTC. Whether Antigravity shows the sentence is still unknown; the operator uses it and can look. Matters to a fork that closes its own instance | `§0bc` |
| Remaining untested surfaces | worker jobs other than `kea.extract` and the session sweep: `autoskill.run`, `kea.cross_extract`, the evolution jobs, the embeddings backfill, the sunset notices (add them to `worker.test.ts`, which runs the real worker since 2026-12-28); oracle/streaming specs need an LLM key; `/settings/reset-knowledge` and `/admin/*` still English | `§0bf`, `§0bb`, `§0ay` |
| Per-device sign-out / admin "revoke sessions" | Revocation is per user only | `§0az` |

## Unattended runs

The operator keeps stop rules for overnight work in the local, gitignored
`CLAUDE.local.md` (backup before deploy; roll back on failed health, lockdown,
live sign-in or new errors; additive migrations only; at most one rollback a
night). If a run stopped on one of them, the reason is written at the top of
this page.

## How to ship (the path used for v2.22.0 – v2.24.0)

1. One PR, many commits (`AGENTS.md`). Wait for required checks when the change
   touches auth, tokens, MCP gating, schema, deps, `deploy/`, or is going to
   production.
2. **Anything on the sign-in path:** build the production image and drive a
   browser against it with a scratch database before merging — sign in, reload
   a protected page, sign out, reset (`GUIDELINES §7`, `APPROACH §5ch`). This is
   what caught a total password-login lockout in v2.22.0 that 12 unit tests
   passed. Recipe used for v2.24.0: tag rollbacks first (a build retags
   `:latest`), `docker compose … build web` without `up`, then `docker run
   --network host -e PORT=3199 -e DATABASE_URL=<scratch>` the new image and
   drive it with `@playwright/test`'s chromium (`chromiumSandbox: false`).
3. Squash-merge, then `./scripts/release.sh vX.Y.Z --publish` **before**
   building — the version label comes from `git describe`.
4. Before a schema change on a live instance: dump the database and tag the
   running images for rollback (below). Apply the migration on its own first;
   additive migrations keep the old code running.
5. Redeploy one service at a time (`./scripts/reload.sh web`, then
   `mcp-server`, then `worker`) — a parallel build can run an 8 GB host out of
   memory. Then `./scripts/verify-lockdown.sh`.
6. Verify as a visitor and as a signed-in user on the live site. A throwaway
   account is fine; delete its rows afterwards in FK order (project → org
   member → org → tokens → credential → user).

## Rollback

```bash
# Before deploying: keep the running images
for s in web mcp-server worker; do docker tag deploy-$s:latest deploy-$s:rollback-<prev>; done
docker exec deploy-db-1 pg_dump -U brain -d brain -Fc > <backup-dir>/pre-<version>.dump

# To roll back code (an additive migration can stay in place)
for s in web mcp-server worker; do docker tag deploy-$s:rollback-<prev> deploy-$s:latest; done
docker compose -f deploy/docker-compose.yml --env-file .env up -d --no-build --force-recreate web mcp-server worker
```

## Read next

- [`AGENTS.md`](../AGENTS.md) — house rules and the Brain memory loop
- [`SUNSET.md`](./SUNSET.md) — closing an instance: the runbook this trial follows
- [`KNOWN_ISSUES.md`](./KNOWN_ISSUES.md) — every tracked risk, newest at `§0bc`
- [`APPROACH.md`](./APPROACH.md) — why the methods are what they are (`§5cr` is the latest: a before/after probe's baseline is a finding too; `§5cq`: judge an update bot by what it skipped, and a leak probe keeps the secret out of its own source; `§5cp`: an observation has a time, and the gaps in a log tell a timer from a person)
- [`GUIDELINES.md`](./GUIDELINES.md) — the rules those lessons became
