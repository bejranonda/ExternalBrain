/**
 * `sunset.sh responses` renders through deploy/sunset/responses.py
 * (docs/SUNSET.md). Run against a stand-in for Resend: the first live run of
 * this script reported every message as "lookup failed (HTTP 403)" because
 * Resend's edge refuses urllib's default User-Agent, which only a real HTTP
 * round trip shows.
 */
import { execFile } from "node:child_process";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = join(__dirname, "..", "..", "..", "..", "deploy", "sunset", "responses.py");

// user_id email role notices first_notice first_export exports mcp_last token
const tsv = (rows: string[][]) => rows.map((r) => r.join("\t")).join("\n");
const ROWS = tsv([
  ["u1", "ada@example.com", "admin", "announce:m-del", "2026-11-13 07:38", "2026-11-14 10:00", "2", "2026-11-15 09:00", "valid"],
  ["u2", "bob@example.org", "user", "announce:m-bnc", "2026-11-13 07:38", "", "0", "2026-08-15 19:05", "expired"],
  ["u3", "cyd@example.net", "user", "announce:m-429", "2026-11-13 07:39", "", "0", "", "none"],
  ["u4", "dee@nomx.invalid", "user", "", "", "", "0", "", "none"],
  ["u5", "eve@example.com", "user", "announce:m-fail", "2026-11-13 07:40", "", "0", "", "expired"],
]);

const seen: { url: string; headers: IncomingHttpHeaders }[] = [];
let throttled = false;
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ url: req.url ?? "", headers: req.headers });
    const id = (req.url ?? "").split("/").pop();
    if (req.headers["user-agent"]?.startsWith("Python-urllib")) return res.writeHead(403).end();
    if (id === "m-429" && !throttled) {
      throttled = true;
      return res.writeHead(429).end();
    }
    const last_event = { "m-del": "delivered", "m-bnc": "bounced", "m-429": "delivered", "m-fail": "failed" }[id ?? ""];
    res.writeHead(last_event ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify({ last_event }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

function run(env: Record<string, string>, rows = ROWS): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "python3",
      ["-I", SCRIPT],
      { encoding: "utf8", env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", SUNSET_AT: "2099-12-14T12:00:00Z", SUNSET_PAUSE_MS: "0", ...env } },
      (err, stdout, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout)),
    );
    child.stdin?.end(rows);
  });
}

describe("sunset responses report", () => {
  it("looks up each notice at the provider and tallies what users did", async () => {
    const out = await run({
      SUNSET_EMAIL_PROVIDER: "resend",
      SUNSET_EMAIL_API_KEY: "test-key",
      SUNSET_RESEND_API: base,
      SUNSET_CONTACT: "hello@example.com",
    });
    expect(seen.length).toBe(5); // four notices, one retried after a 429
    for (const s of seen) {
      expect(s.headers.authorization).toBe("Bearer test-key");
      expect(s.headers["user-agent"]).not.toMatch(/^Python-urllib/);
    }
    expect(out).toContain("5  (4 notified, 1 never notified)");
    expect(out).toMatch(/announce\s+4 sent\s+2 delivered\s+1 bounced\s+1 failed/);
    expect(out).toMatch(/downloaded their data\s+1 of 4/);
    expect(out).toMatch(/used MCP \(their AI was told\)\s+1 of 4/);
    expect(out).toMatch(/can use MCP now \(valid token\)\s+1 of 4/);
    expect(out).toMatch(/ada…@example\.com\s+announce: delivered\s+2026-11-14 10:00 \(×2\)\s+valid\s+2026-11-15 09:00 ✓/);
    // "2026-11-14 10:00 (×2)" is wider than the header; the columns after it must still line up.
    const lines = out.split("\n");
    const header = lines.find((l) => l.includes("MCP TOKEN")) ?? "";
    const ada = lines.find((l) => l.includes("ada…@example.com")) ?? "";
    expect(ada.indexOf("valid")).toBe(header.indexOf("MCP TOKEN"));
    expect(ada.indexOf("2026-11-15")).toBe(header.indexOf("LAST MCP USE"));
    expect(out).toContain("2 account(s) hold MCP tokens that have all expired");
    expect(out).not.toContain("No notified account holds a working MCP token");
    expect(out).toContain("2026-11-14 10:00 (×2)");
    expect(out).toContain("2026-11-15 09:00 ✓");
    expect(out).toMatch(/bounced, complained, failed.*\n\s+bob…@example\.org\n\s+eve…@example\.com/);
    expect(out).toContain("1 account(s) were sent the email but have neither downloaded nor used MCP");
    expect(out).toContain("Replies go to hello@example.com");
    expect(out).not.toContain("ada@example.com");
  });

  it("without a provider key it reports sends only and makes no requests", async () => {
    const before = seen.length;
    const out = await run({ SUNSET_EMAIL_PROVIDER: "disabled", SUNSET_SHOW_EMAILS: "1" });
    expect(seen.length).toBe(before);
    expect(out).toContain("no delivery lookup");
    expect(out).toMatch(/announce\s+4 sent\s+4 sent/);
    expect(out).toContain("ada@example.com");
  });

  // Production on 2026-11-28: every token had run out on 11-13, so "used MCP 0
  // of 14" was certain and told the operator nothing about the users.
  it("says so when no notified account can reach MCP at all", async () => {
    const rows = tsv([
      // Used MCP after the notice, then the token ran out: the count stays 1, it cannot rise further.
      ["u1", "ada@example.com", "admin", "announce:", "2026-11-13 07:38", "", "0", "2026-11-14 09:00", "expired"],
      ["u2", "bob@example.org", "user", "announce:", "2026-11-13 07:38", "", "0", "", "none"],
      // Never emailed (no mail host) but still reachable over MCP — not one of "them".
      ["u3", "cyd@nomx.invalid", "user", "", "", "", "0", "2026-11-20 10:00", "valid"],
    ]);
    const out = await run({ SUNSET_EMAIL_PROVIDER: "disabled" }, rows);
    expect(out).toMatch(/used MCP \(their AI was told\)\s+1 of 2/);
    expect(out).toMatch(/can use MCP now \(valid token\)\s+0 of 2/);
    expect(out).toContain("No notified account holds a working MCP token: \"used MCP\" cannot rise further");
    expect(out).not.toContain("reaches nobody");
    expect(out).not.toContain("hold MCP tokens that have all expired");
  });

  // Production on 2026-12-15, the day after the closure: Resend no longer had the
  // 11-13 announcement and answered 404 for all 14, which the report called
  // "lookup failed"; it also still promised the T-7d and T-1d reminders.
  it("after the closure: aged-out notices are not failures, and no reminder is promised", async () => {
    const rows = tsv([
      ["u1", "ada@example.com", "admin", "announce:m-old,week:m-del,final:m-del", "2020-01-01 07:38", "", "0", "2019-12-03 17:48", "expired"],
      ["u2", "bob@example.org", "user", "announce:m-old2,week:m-bnc", "2020-01-01 07:38", "", "0", "", "none"],
    ]);
    const out = await run(
      {
        SUNSET_AT: "2020-01-14T12:00:00Z",
        SUNSET_DELETE_AT: "2020-02-13T12:00:00Z",
        SUNSET_EMAIL_PROVIDER: "resend",
        SUNSET_EMAIL_API_KEY: "test-key",
        SUNSET_RESEND_API: base,
      },
      rows,
    );
    expect(out).toContain("Sunset responses — closed Tue, 14 Jan 2020, 12:00 UTC");
    expect(out).toMatch(/announce\s+2 sent\s+2 not found at provider \(HTTP 404\)/);
    expect(out).toContain("a 404 for an older notice means it aged");
    expect(out).not.toContain("lookup failed");
    expect(out).toMatch(/bounced, complained, failed or are suppressed — the notices did not reach them:\n\s+bob…@example\.org/);
    expect(out).toContain("1 account(s) were sent the email but neither downloaded nor used MCP before the");
    expect(out).toContain("final dump until 13 Feb 2020. A late request: sunset.sh export <email>.");
    expect(out).not.toContain("reminders go to them automatically");
    // The closure server answers every MCP client; token validity no longer means anything.
    expect(out).not.toContain("can use MCP now");
    expect(out).not.toContain("working MCP token");
    expect(out).not.toContain("tokens that have all expired");
  });

  it("before the closure, once the final reminder is out, it promises no more", async () => {
    const rows = tsv([["u1", "ada@example.com", "user", "announce:,week:,final:", "2026-11-13 07:38", "", "0", "", "none"]]);
    const out = await run({ SUNSET_EMAIL_PROVIDER: "disabled" }, rows);
    expect(out).toContain("the final reminder has gone out, and nothing else reaches them before the closure");
    expect(out).not.toContain("reminders go to them automatically");
  });

  it("prints nothing to attend to when every notified account responded and can reach MCP", async () => {
    const rows = tsv([
      ["u1", "ada@example.com", "admin", "announce:", "2026-11-13 07:38", "2026-11-14 10:00", "1", "2026-11-15 09:00", "valid"],
    ]);
    const out = await run({ SUNSET_EMAIL_PROVIDER: "disabled" }, rows);
    expect(out).toMatch(/Needs attention\n\s+nothing\n/);
  });
});
