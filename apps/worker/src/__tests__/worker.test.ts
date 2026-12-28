/**
 * The worker as it runs in production: `src/index.ts` in its own process,
 * against a real Postgres and a real pg-boss, with a local HTTP server in the
 * provider's place. Importing index.ts starts it, so until 2026-12-28 the only
 * tests were greps over its source — and those cannot see that pg-boss gives
 * `retryLimit: 3` four attempts, that `singletonKey` alone dedups nothing, or
 * that it has no `teamSize` (KNOWN_ISSUES §0bf).
 *
 * The queues live in a schema of their own, dropped at the end. The sweep test
 * is the one that reaches past its own rows: like the real cron, it closes
 * every session in the database idle for more than 24 hours.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { PgBoss } from "pg-boss";
import { db } from "@brain/db";

const WORKER = fileURLToPath(new URL("../..", import.meta.url));
const HOUR = 60 * 60 * 1000;
const DAILY_LIMIT = 4;

const dbReachable = await db.user.count().then(() => true).catch(() => false);
// CI sets REQUIRE_TEST_DB=1: there a missing database fails this suite
// rather than turning it into a green skip.
const guard = dbReachable || process.env.REQUIRE_TEST_DB === "1" ? describe : describe.skip;

async function until<T>(what: string, read: () => Promise<T | null | undefined | false>, ms = 45_000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const v = await read();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const listen = (server: Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });

async function freePort(): Promise<number> {
  const s = createServer();
  const port = await listen(s);
  await new Promise((r) => s.close(r));
  return port;
}

guard("the worker process", () => {
  const tag = randomBytes(5).toString("hex");
  const schema = `pgboss_test_${tag}`;
  const users: string[] = [];
  let healthPort = 0;
  let worker: ChildProcess;
  let output = "";
  let boss: PgBoss;

  /** What the provider does with the next request. 400 is not retried by the SDK or by `callLLMText`. */
  let provider: (callNumber: number) => Promise<"answer" | "refuse">;
  let calls = 0;
  const llm = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      calls += 1;
      void provider(calls).then((verdict) => {
        res.writeHead(verdict === "answer" ? 200 : 400, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            verdict === "answer"
              ? {
                  id: "msg_test",
                  type: "message",
                  role: "assistant",
                  model: "claude-haiku-4-5",
                  content: [{ type: "text", text: '{"findings": []}' }],
                  stop_reason: "end_turn",
                  usage: { input_tokens: 1, output_tokens: 1 },
                }
              : { type: "error", error: { type: "invalid_request_error", message: `refused ${tag}` } },
          ),
        );
      });
    });
  });

  const newSession = async (over: { startedAt?: Date; userId?: string } = {}) => {
    let userId = over.userId;
    if (!userId) {
      ({ id: userId } = await db.user.create({
        data: { email: `worker-${tag}-${users.length}@test.local` },
        select: { id: true },
      }));
      users.push(userId);
    }
    const { id } = await db.session.create({
      data: { userId, clientType: "test", ...(over.startedAt ? { startedAt: over.startedAt } : {}) },
      select: { id: true },
    });
    return { sessionId: id, userId };
  };
  const status = (id: string) =>
    db.session.findUniqueOrThrow({
      where: { id },
      select: { extractionStatus: true, extractionError: true },
    });
  /** Queue defaults apply, except that a retry does not wait out the backoff. */
  const send = async (queue: string, data: object) => {
    const id = await boss.send(queue, data, { retryBackoff: false });
    if (!id) throw new Error(`${queue} refused the job`);
    return id;
  };
  const finished = (queue: string, id: string) =>
    until(`${queue} ${id} to finish`, async () => {
      const [job] = await boss.findJobs(queue, { id });
      return job && ["completed", "failed"].includes(job.state) ? job : null;
    });

  beforeAll(async () => {
    const llmPort = await listen(llm);
    healthPort = await freePort();
    worker = spawn("node_modules/.bin/tsx", ["src/index.ts"], {
      cwd: WORKER,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        DATABASE_URL: process.env.DATABASE_URL,
        PG_BOSS_SCHEMA: schema,
        WORKER_HEALTH_PORT: String(healthPort),
        KEA_MODEL: "claude-haiku-4-5",
        ANTHROPIC_API_KEY: "test",
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${llmPort}`,
        MAX_KEA_EXTRACTIONS_PER_DAY: String(DAILY_LIMIT),
      },
    });
    worker.stdout?.on("data", (d) => (output += d));
    worker.stderr?.on("data", (d) => (output += d));
    await until(
      "the worker's health endpoint",
      async () => {
        if (worker.exitCode !== null) throw new Error(`worker exited ${worker.exitCode}:\n${output}`);
        return fetch(`http://127.0.0.1:${healthPort}/health`).then((r) => r.ok, () => false);
      },
    );
    boss = new PgBoss({
      connectionString: process.env.DATABASE_URL ?? "",
      schema,
      supervise: false,
      schedule: false,
    });
    await boss.start();
  }, 60_000);

  afterAll(async () => {
    // Not SIGKILL: `worker` is the tsx wrapper, which cannot forward it, and
    // the worker underneath would be left running after a filtered or failed run.
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      const exited = once(worker, "exit");
      worker.kill("SIGTERM");
      await exited;
    }
    await boss?.stop({ graceful: false });
    llm.close();
    await db.auditLog.deleteMany({ where: { actorUserId: { in: users } } });
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  }, 40_000);

  beforeEach(() => {
    calls = 0;
    provider = async () => "answer";
  });

  it("creates every queue it works or schedules, with the dead-letter queue behind session work", async () => {
    const queues = new Map((await boss.getQueues()).map((q) => [q.name, q]));
    const scheduled = (await boss.getSchedules()).map((s) => s.name);
    expect(scheduled).toHaveLength(8);
    for (const name of scheduled) expect(queues.has(name), name).toBe(true);
    expect(queues.has("dlq")).toBe(true);
    for (const name of ["kea.extract", "autoskill.run", "kea.cross_extract"]) {
      expect(queues.get(name)?.deadLetter, name).toBe("dlq");
    }
    expect(queues.get("kea.extract")?.retryLimit).toBe(3);
  });

  it("drops a malformed payload instead of retrying it", async () => {
    const job = await finished("kea.extract", await send("kea.extract", { sessionId: 7 }));
    expect(job.state).toBe("completed");
    expect(job.retryCount).toBe(0);
    expect(calls).toBe(0);
  });

  it("completes the job when the session was deleted before it ran", async () => {
    const { userId } = await newSession();
    const job = await finished("kea.extract", await send("kea.extract", { sessionId: `gone-${tag}`, userId }));
    expect(job.state).toBe("completed");
    expect(calls).toBe(0);
  });

  it("does not call a session failed while a retry is still to come", async () => {
    const s = await newSession();
    const seen: (string | null)[] = [];
    provider = async (n) => {
      seen.push((await status(s.sessionId)).extractionStatus);
      return n <= 3 ? "refuse" : "answer";
    };
    const job = await finished("kea.extract", await send("kea.extract", s));
    expect(job.state).toBe("completed");
    expect(seen).toEqual([null, null, null, null]);
    expect(await status(s.sessionId)).toEqual({ extractionStatus: "ok", extractionError: null });
  });

  it("marks the session failed and dead-letters the job once the last attempt fails", async () => {
    const s = await newSession();
    provider = async () => "refuse";
    const job = await finished("kea.extract", await send("kea.extract", s));
    expect(job.state).toBe("failed");
    expect(calls).toBe(4);
    const after = await status(s.sessionId);
    expect(after.extractionStatus).toBe("failed");
    expect(after.extractionError).toContain(`refused ${tag}`);
    const dead = await until("the dead letter", async () => {
      const jobs = await boss.findJobs<{ sessionId: string }>("dlq");
      return jobs.find((j) => j.data.sessionId === s.sessionId);
    });
    expect(dead.data).toEqual(s);
  });

  it("runs one extraction at a time and drops none that arrive together", async () => {
    let running = 0;
    let peak = 0;
    provider = async () => {
      peak = Math.max(peak, ++running);
      // Longer than pg-boss's 2 s poll, so a second consumer would get here.
      await new Promise((r) => setTimeout(r, 3_000));
      running -= 1;
      return "answer";
    };
    const sessions = [await newSession(), await newSession()];
    const ids = await Promise.all(sessions.map((s) => send("kea.extract", s)));
    for (const id of ids) await finished("kea.extract", id);
    expect(peak).toBe(1);
    for (const s of sessions) expect((await status(s.sessionId)).extractionStatus).toBe("ok");
  });

  it("counts every run against the user's daily limit, failed or repeated", async () => {
    const { sessionId: failing, userId } = await newSession();
    const close = async (sessionId: string) => {
      await finished("kea.extract", await send("kea.extract", { sessionId, userId }));
      return (await status(sessionId)).extractionStatus;
    };
    provider = async () => "refuse";
    expect(await close(failing)).toBe("failed");
    expect(await close(failing)).toBe("failed");
    provider = async () => "answer";
    const { sessionId: working } = await newSession({ userId });
    for (let i = 2; i < DAILY_LIMIT; i++) expect(await close(working)).toBe("ok");
    calls = 0;

    // Skipping overwrites the session's status, which must not free a slot.
    expect(await close(failing)).toBe("skipped_quota");
    expect(await close(working)).toBe("skipped_quota");
    expect(await close((await newSession({ userId })).sessionId)).toBe("skipped_quota");
    expect(calls).toBe(0);

    // The limit is per user.
    await finished("kea.extract", await send("kea.extract", await newSession()));
    expect(calls).toBe(1);
  });

  it("closes sessions idle for a day and leaves the ones still in use", async () => {
    const old = new Date(Date.now() - 25 * HOUR);
    const idle = await newSession({ startedAt: old });
    const active = await newSession({ startedAt: old });
    await db.sessionEvent.create({
      data: { sessionId: active.sessionId, eventType: "file_modified", payload: { path: "a.ts" } },
    });
    const fresh = await newSession();
    await finished("session.sweep_abandoned", await send("session.sweep_abandoned", {}));
    const outcome = async (id: string) =>
      (await db.session.findUniqueOrThrow({ where: { id }, select: { outcome: true, endedAt: true } }));
    expect(await outcome(idle.sessionId)).toEqual({ outcome: "abandoned", endedAt: expect.any(Date) });
    expect((await outcome(active.sessionId)).endedAt).toBeNull();
    expect((await outcome(fresh.sessionId)).endedAt).toBeNull();
  });

  // Last: it stops the worker.
  it("finishes the job in hand on SIGTERM, then exits 0", async () => {
    const s = await newSession();
    const exited = new Promise<number | null>((resolve) => worker.once("exit", (code) => resolve(code)));
    provider = async () => {
      worker.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 1_500));
      return "answer";
    };
    const id = await send("kea.extract", s);
    expect(await exited).toBe(0);
    expect(calls).toBe(1);
    expect((await status(s.sessionId)).extractionStatus).toBe("ok");
    const [job] = await boss.findJobs("kea.extract", { id });
    expect(job?.state).toBe("completed");
  });
});
