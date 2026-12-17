/**
 * `sunset.sh export <email>` (docs/SUNSET.md §4) runs this CLI against a
 * restored copy of the final dump to answer a late data request. The run that
 * matters happens once, after the instance has closed, by an operator who
 * mails the result to a person — so it is exercised here as that operator runs
 * it: a child process with only DATABASE_URL in its environment.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "@brain/db";
import { EXPORT_FORMAT } from "@brain/core";

const WORKER = fileURLToPath(new URL("../..", import.meta.url));
const TSX = join(WORKER, "node_modules/.bin/tsx");

const run = (...args: string[]) =>
  new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(
      TSX,
      ["src/export-user-data.ts", ...args],
      { cwd: WORKER, env: { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: process.env.DATABASE_URL } },
      (e, out, err) => resolve({ code: e ? (typeof e.code === "number" ? e.code : -1) : 0, out, err }),
    );
  });

const mode = async (path: string) => (await stat(path)).mode & 0o777;

const dbReachable = await db.user.count().then(() => true).catch(() => false);
// CI sets REQUIRE_TEST_DB=1: there a missing database fails this suite
// rather than turning it into a green skip.
const guard = dbReachable || process.env.REQUIRE_TEST_DB === "1" ? describe : describe.skip;

guard("export:user", () => {
  const tag = randomBytes(5).toString("hex");
  const solo = `export-${tag}@test.local`;
  const twinLower = `twin-${tag}@test.local`;
  const twinUpper = `Twin-${tag}@test.local`;
  let soloId = "";
  let twinUpperId = "";
  const users: string[] = [];
  const dirs: string[] = [];
  const outDir = async () => {
    const dir = await mkdtemp(join(tmpdir(), "brain-export-"));
    dirs.push(dir);
    return dir;
  };

  beforeAll(async () => {
    const create = async (email: string) => {
      const { id } = await db.user.create({ data: { email } });
      users.push(id);
      return id;
    };
    soloId = await create(solo);
    twinUpperId = await create(twinUpper);
    await create(twinLower);
    await db.knowledge.create({
      data: { ownerUserId: soloId, type: "principle", extractedBy: "user", triggerText: "when exporting", ruleText: `rule ${tag}` },
    });
  });
  afterAll(async () => {
    await db.knowledge.deleteMany({ where: { ownerUserId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  });

  it("finds one account whatever the case typed, writes both files 600, and names the stored address", async () => {
    const dir = await outDir();
    const first = await run("--email", solo.toUpperCase(), "--out", dir);
    expect(first.err).toBe("");
    expect(first.code).toBe(0);
    expect(first.out).toContain("1 live rules, 0 retired, 0 sessions");
    expect(first.out).toContain(`Send them to ${solo} only`);

    const files = (await readdir(dir)).sort();
    expect(files).toHaveLength(2);
    const [json = "", md = ""] = files;
    expect(json).toMatch(new RegExp(`^external-brain-\\d{4}-\\d{2}-\\d{2}-${soloId}\\.json$`));
    expect(md).toBe(json.replace(/\.json$/, ".md"));

    const bundle = JSON.parse(await readFile(join(dir, json), "utf8"));
    expect(bundle.format).toBe(EXPORT_FORMAT);
    expect(bundle.user.email).toBe(solo);
    expect(bundle.knowledge.map((k: { ruleText: string }) => k.ruleText)).toEqual([`rule ${tag}`]);
    expect(await readFile(join(dir, md), "utf8")).toContain(`rule ${tag}`);

    // A second run overwrites in place, and writeFile's mode only applies to
    // a new file: the CLI must tighten what is already there.
    for (const f of files) await chmod(join(dir, f), 0o644);
    expect((await run("--email", solo, "--out", dir)).code).toBe(0);
    for (const f of files) expect(await mode(join(dir, f))).toBe(0o600);
  });

  it("accounts that differ only in case: the exact address wins, any other spelling is refused", async () => {
    const dir = await outDir();
    const exact = await run("--email", twinUpper, "--out", dir);
    expect(exact.code).toBe(0);
    expect(exact.out).toContain(`Send them to ${twinUpper} only`);
    expect(await readdir(dir)).toEqual(expect.arrayContaining([expect.stringContaining(twinUpperId)]));

    const empty = await outDir();
    const guess = await run("--email", twinLower.toUpperCase(), "--out", empty);
    expect(guess.code).toBe(1);
    expect(guess.err).toContain(`2 accounts match ${twinLower.toUpperCase()} ignoring case`);
    expect(await readdir(empty)).toEqual([]);
  });

  it("refuses an unknown address and a relative output directory", async () => {
    const dir = await outDir();
    const unknown = await run("--email", `nobody-${tag}@test.local`, "--out", dir);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain(`no account with the email nobody-${tag}@test.local`);

    const relative = await run("--email", solo, "--out", "exports");
    expect(relative.code).toBe(2);
    expect(relative.err).toContain("usage:");
    expect(await readdir(dir)).toEqual([]);
  });
});
