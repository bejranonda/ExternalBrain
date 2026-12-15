/**
 * One account's data as the files the user could have downloaded from
 * Settings → Your data — for answering a late data request after an instance
 * has closed (docs/SUNSET.md §4). The web app that served the download is
 * gone by then; without this, "answer late requests from the final dump"
 * meant hand-writing SQL against a restored copy, in a format no External
 * Brain import reads.
 *
 * `sunset.sh export <email>` restores the final dump into a throwaway database
 * and runs this against it. Nothing is audited: the database it reads is a
 * copy that is removed when it finishes.
 *
 * Usage:
 *   DATABASE_URL=… pnpm --filter @brain/worker export:user -- --email a@b.c --out /root/brain-backups
 *
 * Writes `external-brain-<date>-<userId>.json` and `.md` (mode 600) into
 * `--out` and prints their paths.
 */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { db } from "@brain/db";
import { buildUserDataBundle, renderKnowledgeMarkdown } from "@brain/core";

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
}

async function main(): Promise<number> {
  const email = flag("email")?.trim();
  const out = flag("out");
  if (!email || !out || !isAbsolute(out)) {
    console.error("usage: export:user -- --email <address> --out <absolute directory>");
    return 2;
  }
  // Sign-in lowercases the address it looks up (apps/web/auth.ts), but older
  // OAuth accounts may differ from each other only in case: an exact match
  // wins, and an ambiguous one is refused rather than exporting a guess.
  const matches = await db.user.findMany({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true, email: true },
    take: 2,
  });
  const user = matches.find((u) => u.email === email) ?? (matches.length === 1 ? matches[0] : undefined);
  if (!user) {
    console.error(
      matches.length
        ? `${matches.length} accounts match ${email} ignoring case; give the exact address`
        : `no account with the email ${email}`,
    );
    return 1;
  }
  const bundle = await buildUserDataBundle(user.id);
  if (!bundle) return 1;

  await mkdir(out, { recursive: true, mode: 0o700 });
  const base = join(out, `external-brain-${bundle.exportedAt.slice(0, 10)}-${user.id}`);
  const files: [string, string][] = [
    [`${base}.json`, JSON.stringify(bundle, null, 2)],
    [`${base}.md`, renderKnowledgeMarkdown(bundle)],
  ];
  for (const [path, body] of files) {
    await writeFile(path, body, { mode: 0o600 });
    // writeFile's mode applies only to a new file; a re-run overwrites in place.
    await chmod(path, 0o600);
  }
  const live = bundle.knowledge.filter((k) => k.deletedAt === null).length;
  console.log(`${live} live rules, ${bundle.knowledge.length - live} retired, ${bundle.sessions.length} sessions`);
  for (const [path] of files) console.log(path);
  // Whoever asked, the files go only to the address the account holds: a
  // request from any other address proves nothing about who owns the data.
  console.log(`Send them to ${user.email} only — the address this account was registered with.`);
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
