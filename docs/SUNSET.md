# Closing an instance (sunset)

How to shut an External Brain instance down without stranding the people who
use it: announce, give notice, let them take their data, remind them, close,
keep a backup for a stated period, then delete. Written for any operator — a
fork ending a hosted trial follows exactly the same steps.

The hosted trial at `brain.autobahn.bot` used this runbook: announced
2026-11-13, closed 2026-12-14 12:00 UTC, data deleted 2027-01-13 (see
`docs/HANDOFF.md`).

---

## 1. The shape of a good shutdown

| Step | Why |
|---|---|
| **Announce with a date** on every channel — email, in-app banner, and the MCP responses agents read | People connected only through an AI tool never open the web app; an email alone misses the agent, a banner alone misses the inactive user. |
| **Notice period** — 30 days is the usual standard, 14 the minimum that reads as fair | Long enough to export and move, short enough that nobody forgets. |
| **Close signups** at the announcement | New accounts on a closing service only create people to disappoint. |
| **Self-serve export** — Settings → Your data → Download (JSON + Markdown) | Without it, the operator becomes the export queue. The Markdown is the user's rules, ready for `CLAUDE.md` / `AGENTS.md`. |
| **Somewhere to go** — the repo is open source; Settings → Your data → Import loads an export into a new Brain | "We're closing" lands far better with "here is how you keep going". |
| **Reminders** at T-7 days and T-1 day | Most people act on the last reminder. |
| **Close cleanly** — answer 410 with an explanation, not a connection error | A refused connection reads as an outage; MCP clients retry and report a generic failure. 410 says *gone, on purpose*. |
| **Retain, then delete** — keep a final backup for a stated period (30 days here), then delete everything, backups included | Answers the "I missed the emails" request, then honours storage limitation (GDPR Art. 5(1)(e)). State the deletion date in every notice. |
| **Revoke third-party credentials** | LLM, email and OAuth keys outlive the server unless someone revokes them. |

---

## 2. Settings

All in `.env`; `deploy/docker-compose.yml` forwards them to web, MCP server and worker.

| Variable | Values | Effect |
|---|---|---|
| `SERVICE_SUNSET_AT` | ISO instant **with time and zone**, e.g. `2026-12-14T12:00:00Z` | Turns the whole feature on. Unset = no change anywhere. A bare date is refused by every part (it would read as UTC midnight in one and fail in another). |
| `SERVICE_SUNSET_KIND` | `trial` \| `closure` (default `closure`) | Wording only: "the trial ends" vs "the service closes". |
| `SERVICE_SUNSET_DELETE_AT` | ISO instant with zone, after `SERVICE_SUNSET_AT` | When all data is deleted. Default: `SERVICE_SUNSET_AT` + 30 days. |
| `SERVICE_SUNSET_EMAILS` | `off` (default) \| `dry_run` \| `send` | Worker notice emails. `dry_run` logs each recipient without sending — always run it first. |

`EMAIL_REPLY_TO` (or `EMAIL_FROM`) becomes the contact address on the closure
page for late data requests during retention; `scripts/sunset.sh render`
refuses to run without one.

---

## 3. What users see

**From the moment `SERVICE_SUNSET_AT` is set (notice period):**

- A banner on every page with the date, a link to Settings → Your data, and the self-hosting link.
- Every MCP tool response carries a `serviceNotice` field, and the server's
  `instructions` lead with the same text, so the agent tells its user.
- Registration is closed on every path (email + password, voucher, GitHub
  first sign-in, invite sign-up). Existing accounts work as before.
- Settings → Your data: download as JSON (complete) or Markdown (rules), and
  import a JSON export (the target for people who self-host). Every email
  links straight to it (`/settings/data`). A reader who is signed out is
  returned there after signing in; before v2.25.2 they landed on Tokens.
  An account that never set a password (made by GitHub sign-in or agentic
  onboarding) gets in through **Forgot password**, which sets the first
  password. The emails do not say so; on the reference instance that is 2
  of the 12 delivered recipients (`KNOWN_ISSUES §0bc`, 2026-12-07). After a
  reset, sign-in lands on the dashboard, not on Your data.

**Emails** — the worker job `service.sunset_notices` runs hourly (at :05) and
once at boot. Each account gets at most one email per stage:

| Stage | When | Content |
|---|---|---|
| `announce` | as soon as sending is enabled, until 7 days before | date, export, self-hosting, deletion date |
| `week` | inside the last 7 days | reminder |
| `final` | inside the last 24 hours | last call |

A send is recorded in the audit log as `service.sunset_notice.<stage>` with
the sunset instant in its payload, only after the provider accepted it — so a
crash can repeat an email, never skip one, and **a postponed date is
announced again** (the record is per stage *and* date). The record is re-read
just before each send, so an overrunning job and the next hourly one cannot
both mail the same account. Addresses whose domain has no mail host (test domains, erased accounts)
are skipped. A stage that was missed (e.g. sending switched on late) is not
sent retroactively; the next stage covers it.

**After `sunset.sh close`:**

- `https://<web host>/…` — every path answers **410 Gone** with a trilingual
  page (English, Thai, German): what ended and when, how to remove the MCP
  server, the deletion date and the contact for late requests, how to run
  your own Brain.
- `https://<mcp host>/…` — every path (including `/mcp` and `/health`)
  answers 410 with a JSON-RPC error whose `message` says the same in one
  sentence, so an MCP client shows something readable. Checked on
  2026-12-17: Claude Code shows the whole sentence both ways — a tool call
  in a session that connected before the close fails with it, and
  `claude mcp list`/`get` reports "Failed to connect" with it as the issue.
  The official TypeScript SDK client (Streamable HTTP) carries it in the
  error message, so any client that prints that error shows it. A client
  may still treat the 410 as temporary and keep retrying (one Antigravity
  client did for 17 hours, `KNOWN_ISSUES §0bc`). Expect clients for weeks:
  on the reference instance, newer Antigravity versions were still calling
  five days after the close, at the rhythm of someone working.

---

## 4. `scripts/sunset.sh`

```
./scripts/sunset.sh status                      # settings, phase, what is running, latest final dump, timer
./scripts/sunset.sh responses [--emails]        # how users responded: delivery, downloads, MCP use (read-only)
./scripts/sunset.sh export <email>              # after close: a late data request, answered from the final dump
./scripts/sunset.sh render                      # render the closure page + nginx config (also done by close)
./scripts/sunset.sh close [--dry-run] [--early] # the shutdown itself
./scripts/sunset.sh reopen                      # undo close (before purge only)
./scripts/sunset.sh schedule [--print]          # one-shot systemd timer that runs close at SERVICE_SUNSET_AT
./scripts/sunset.sh unschedule
./scripts/sunset.sh purge --print               # show exactly what purge would delete
./scripts/sunset.sh purge --confirm-delete-all-data [--early]
```

**`close`** — refuses before `SERVICE_SUNSET_AT` (2 minutes of clock slack;
`--early` overrides) and does nothing if already closed. Then:

1. Final `pg_dump -Fc` to `/root/brain-backups/final-<UTC yyyymmddHHMM>.dump`,
   mode 600, checked with `pg_restore --list`. **If the dump fails, nothing is
   stopped.** It is taken while the stack still runs, so a write in the
   seconds before step 3 is in the volume but not in the dump — at the sunset
   instant, after a month's notice, that window is accepted.
2. Renders `deploy/sunset/rendered/` (gitignored) from
   `deploy/sunset/*.tmpl` via `deploy/sunset/render.py`.
3. Records and stops every running container of the `deploy` compose project
   (by label — never another project's). Volumes are untouched.
4. Starts the closure server (`deploy/sunset/docker-compose.sunset.yml`,
   project `brain-sunset`, `nginx:1.27.5-alpine`, read-only, 32 MB) on the
   **same loopback ports** the web and MCP containers used — so the host's
   reverse proxy and TLS certificates need no change.
5. Verifies both ports answer 410. If the closure server fails to start or
   verify, it **rolls back**: stops itself and restarts what it stopped,
   judged by `/api/healthz` + `/health` answering 200 — not by container
   state (see below). If even that fails it says `ROLLBACK INCOMPLETE` and
   prints the command to run; it never claims the site is up when it is not.

Each step is logged with a timestamp to stdout and `/var/log/brain-sunset.log`.

**`reopen`** — stops the closure server and restarts the recorded containers
with the same HTTP-verified restart.

> **Docker gotcha the restart handles.** A container whose start once failed
> on a port conflict comes back from a later `docker start` *running but
> attached to no network* (seen on Docker 29.4) — `docker ps` says Up, every
> request fails. So the restart checks HTTP, and when a plain start does not
> bring the site back it recreates those services with
> `docker compose up -d --no-build --force-recreate <services>`.

**`responses`** — read-only. One line per account: the latest notice and
what Resend says became of it (`delivered`, `bounced`, `suppressed`, …),
when the account first downloaded its data after its first notice (the
`user.data_export` audit row), and when any of its MCP tokens was last used —
marked ✓ when that was after the notice, i.e. its AI tool has carried the
`serviceNotice`. A `MCP TOKEN` column says whether the account still holds a
token the MCP server accepts (`valid` / `expired` / `none`): the
`serviceNotice` only reaches accounts with a `valid` one, so read "used MCP"
against "can use MCP now". On the reference instance every token had expired
by the day of the announcement (90-day default lifetime, `KNOWN_ISSUES
§0bc`) — the MCP channel reached nobody, and the report now says so. It ends
with what needs attention: addresses that bounced, accounts that were sent
the email but have done neither, and accounts the MCP notice cannot reach. Addresses are
masked unless `--emails`. Run it after each notice stage: Resend keeps
sent-email logs for a limited time, and a notice older than that reads
`not found at provider (HTTP 404)` — aged out, not failed. On the reference
instance the announcement was still found 24 days after it was sent and gone
at 32. After `close` the database is stopped, so `responses` restores the
latest final dump into a throwaway Postgres and reports from that (see
`export` below for how). What it cannot see, by design or by reach:

- **Replies.** They go to `EMAIL_REPLY_TO`; read that mailbox. Check where
  it actually forwards before relying on it — on the reference instance it
  is a Cloudflare Email Routing address, not the operator's inbox. The
  check costs nothing if an account uses that address: its own notice is a
  test message. On the reference instance both notices to it were
  `delivered`, and neither reached the operator's inbox (2026-12-08,
  `KNOWN_ISSUES §0bc`). After the closure the same address is the contact
  for late data requests on the closure page, so it has to be read until
  purge.
- **Opens and clicks.** Not tracked (`PRIVACY.md`): a tracking pixel would
  be the first one in the product, Apple Mail and others pre-fetch images so
  the number is noise anyway, and a download is the response that counts.
- **Who saw the banner, or followed the link.** The app records no page
  views. The reverse proxy's access log does (`PRIVACY.md §1`), with no
  account attached, so it can tell you *how many* people arrived, never
  *who*. To count arrivals after a notice, count requests to
  `/settings/data` and `/signin?callbackUrl=…` in aggregate, without
  printing addresses. Exclude crawlers by the token they declare, not by
  "looks like a browser": on 2026-12-07 Meta's crawler, a full Chrome user
  agent with `meta-webindexer` appended, fetched `/settings/data` and
  followed it to sign-in. That is exactly what a recipient's click looks
  like (`KNOWN_ISSUES §0bc`).

"Sent" in the worker's log means *the provider accepted it*. The first
announcement logged 14 sent, 0 failed; `responses` showed two of them had
hard-bounced. Resend puts a hard-bounced address on its suppression list,
so the reminders to it are marked `suppressed` rather than bouncing again
and do not count against the sender's bounce rate — but nobody at that
address will hear about the closure by email.

**`export <email>`** — answers a late data request after `close`, with the
same two files Settings → Your data would have given: the JSON bundle (which
another External Brain's import reads) and the Markdown rules. It restores
the latest final dump into a throwaway Postgres whose data directory is a
tmpfs, so no copy lands on disk (the image declares a volume there, and a
`docker rm` without `-v` would leave a full copy behind), runs the app's own
export code against it (`pnpm --filter @brain/worker export:user`), and
removes the database on exit. The files go into `/root/brain-backups/`
(mode 600), where `purge` deletes them with the dumps. It needs the repo's
Node toolchain (`pnpm install`) on the host. Send the files **only to the
address the account holds**, which the command prints, never to whoever
asked: a request from another address proves nothing about who owns the data.
Until 2026-12-15 this step was a sentence in the timeline with no command
behind it (`KNOWN_ISSUES §0bc`). `apps/worker/src/__tests__/export-user-data.test.ts`
runs the export command the way `export` does, as a child process with only
`DATABASE_URL` set.

**`schedule`** — renders the closure page first (so a setting it cannot use
fails now, not unattended at the sunset instant), then writes
`brain-sunset.service` + `brain-sunset.timer` to
`/etc/systemd/system` and enables the timer for `SERVICE_SUNSET_AT` (UTC).
`Persistent=false` on purpose: if the host is down at that moment, the close
does not fire on the next boot at a time nobody announced; run `close` by
hand instead. `schedule --print` shows the units without installing.

**`purge`** — deletes all user data. Refuses unless **all** of:
`--confirm-delete-all-data`; now ≥ `SERVICE_SUNSET_DELETE_AT` (`--early`
overrides); an interactive terminal (it is never for agents or timers); the
`deploy` stack already stopped; and the operator types the web hostname at
the prompt. It removes the `deploy` project's containers, volumes and
networks and every file in `/root/brain-backups/` (the dumps and any
`export` files), then re-renders the
closure page to say the data *was* deleted. It keeps the closure server,
`.env` and every other compose project, and lists (but does not delete) the
built images. Run `purge --print` first.

It also lists, and does not delete, **unattached volumes that hold a Postgres
data directory**. A dump restored by hand into a plain `docker run postgres`
container leaves one: the image declares a volume for its data directory, a
`docker rm` without `-v` keeps it, and no compose label says whose it is, so
`purge` cannot know whether it is this instance's data. On the reference host
on 2026-12-17 there were 12, from test databases made between April and
December: 10 held only test addresses (none shared a domain with a real
account) and 2 had no tables. A copy of real data left this way would outlive
the deletion date the notices promised.

For a scratch rehearsal, every path is overridable: `ENV_FILE`,
`DEPLOY_PROJECT`, `DEPLOY_COMPOSE_FILE`, `DB_CONTAINER`, `SUNSET_PROJECT`,
`BACKUP_DIR`, `SUNSET_LOG`, and `DB_IMAGE` (the Postgres image the final dump
is restored into; the `db` service's image by default).

---

## 5. Timeline

| When | Who | What |
|---|---|---|
| T-30d | operator | Set `SERVICE_SUNSET_AT` / `_KIND` / `_DELETE_AT`, `SERVICE_SUNSET_EMAILS=dry_run`; redeploy web, mcp-server, worker. Check the banner, an MCP response, registration refused, export + import. |
| T-30d | operator | Read the worker's dry-run log (recipients, skipped domains). Set `SERVICE_SUNSET_EMAILS=send`, recreate the worker — the announcement goes out at boot. |
| T-30d | operator | `./scripts/sunset.sh close --dry-run --early`, then `./scripts/sunset.sh schedule`. |
| T-30d + 1h | operator | `./scripts/sunset.sh responses` — bounces, and whether anyone has downloaded yet. |
| T-7d, T-1d | worker | Reminder emails, automatically. Run `responses` after each. |
| T | timer (or operator) | `sunset.sh close`. Check `status`, open both hostnames, read `/var/log/brain-sunset.log`. |
| T … T+30d | operator | Read the `EMAIL_REPLY_TO` mailbox: the closure page names it for late data requests, and it is the only way back for someone whose MCP client is still configured. Send a test message to it once after the close. Answer one with `sunset.sh export <email>` and send the files to the address the account holds. `responses` still works, from the final dump. |
| T+30d | operator, at a terminal | `sunset.sh purge --print`, then `purge --confirm-delete-all-data`. |
| T+30d → | operator | The after-purge checklist below. |

---

## 6. After purge

- [ ] Revoke the LLM provider keys in `.env` (OpenAI, Anthropic, Gemini, embedding provider) at each provider.
- [ ] Revoke the email provider key (Resend) and remove the sending domain if nothing else uses it.
- [ ] Delete the GitHub OAuth app (`AUTH_GITHUB_ID`).
- [ ] Delete any off-host backup copies (if the `backup-replicate` profile was ever enabled) — `purge` only sees this host.
- [ ] Remove the unattached Postgres volumes `purge --print` listed under "NOT deleted", after checking each one is yours (`docker volume rm <name>`). Any that holds a restored copy of this instance's data is user data like the rest.
- [ ] Keep TLS renewal working **for as long as the closure page is served** — an expired certificate turns the 410 page into a browser error. The `prod-drift` workflow's endpoints job keeps checking both certificates daily and treats the closure server's 410 as closed-on-purpose (`CICD.md`).
- [ ] When the page has served its purpose (a few months), stop the closure server (`docker compose -p brain-sunset -f deploy/sunset/docker-compose.sunset.yml down`), remove the nginx sites and certificates, and delete the DNS records. Then delete the `BRAIN_DEPLOY_URL` and `BRAIN_MCP_URL` repository secrets, or the daily check fails on hosts that are gone.
- [ ] Then remove `.env` — it still holds the secrets above.
