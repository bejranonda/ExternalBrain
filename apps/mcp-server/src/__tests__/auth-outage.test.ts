/**
 * A database outage is not a bad token. The bootstrap check used to turn every
 * failure into 401 "Invalid or expired token", so for the length of an outage
 * each client was told to replace a credential that was fine, and the log
 * recorded a rejected bearer instead of the error (KNOWN_ISSUES §0bg).
 *
 * Runs the real server process against a port nothing listens on, so it needs
 * no Postgres.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../..", import.meta.url));

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

describe("the MCP server while the database is down", () => {
  let server: ChildProcess;
  let url = "";
  let output = "";

  beforeAll(async () => {
    const [httpPort, deadDbPort] = [await freePort(), await freePort()];
    url = `http://127.0.0.1:${httpPort}`;
    server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: SERVER,
      env: {
        ...process.env,
        NODE_ENV: "test",
        MCP_TRANSPORT: "http",
        MCP_SERVER_HTTP_PORT: String(httpPort),
        DATABASE_URL: `postgresql://nobody:none@127.0.0.1:${deadDbPort}/none`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [server.stdout, server.stderr]) {
      stream?.on("data", (d: Buffer) => (output += d.toString()));
    }
    for (let i = 0; i < 200; i++) {
      if (await fetch(`${url}/health`).then(() => true, () => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`server did not start:\n${output}`);
  }, 30_000);

  afterAll(async () => {
    if (server.exitCode !== null) return;
    server.kill("SIGKILL");
    await once(server, "exit");
  });

  const initialize = (headers: Record<string, string>) =>
    fetch(`${url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "auth-outage-test", version: "0.1" },
        },
      }),
    });

  it("answers 503 and logs the cause, without handing out a session", async () => {
    const res = await initialize({ authorization: "Bearer bp_not_checked" });
    expect(res.status).toBe(503);
    expect(res.headers.get("www-authenticate")).toBeNull();
    expect(res.headers.get("mcp-session-id")).toBeNull();
    const body = await res.text();
    expect(body).not.toMatch(/token/i);
    expect(body).not.toMatch(/serverInfo|127\.0\.0\.1/);
    await expect.poll(() => output, { timeout: 5_000 }).toContain("mcp.auth.unavailable");
  });

  it("still answers 401 to a request without a bearer", async () => {
    expect((await initialize({})).status).toBe(401);
  });
});
