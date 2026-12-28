/**
 * POST /api/admin/gdpr/erase/:userId must remove the account, not rename it.
 *
 * Until 2026-12-28 the route only anonymised the User row, and its header said
 * the related tables cascaded. Cascades fire on DELETE, never on UPDATE, so the
 * password, the MCP tokens and every rule and session stayed (KNOWN_ISSUES
 * §0bg). The sweep below reads every text column in the schema, so a new table
 * holding a user id is covered without anyone remembering to add it here.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { db } from "@brain/db";
import { ensureDefaultProject } from "@brain/core";
import * as adminAuth from "@/lib/brain/admin-auth";
import { POST } from "./route.js";

const dbReachable = await db.$queryRaw`SELECT 1`.then(
  () => true,
  () => false,
);
const guard = dbReachable ? describe : describe.skip;

const tag = () => randomBytes(6).toString("hex");
const userIds: string[] = [];

async function makeUser(label: string, role = "user") {
  const user = await db.user.create({
    data: { email: `erase-${label}-${tag()}@test.local`, name: `Erase ${label}`, role },
    select: { id: true, email: true },
  });
  userIds.push(user.id);
  const project = await ensureDefaultProject(db, user.id);
  const { organizationId } = await db.project.findUniqueOrThrow({
    where: { id: project.projectId },
    select: { organizationId: true },
  });
  return { ...user, projectId: project.projectId, orgId: organizationId };
}

function erase(userId: string, body: unknown = { confirm: true, reason: "user_request" }) {
  return POST(
    new Request("http://test.local/", { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ userId }) },
  );
}

/** Every `Table.column` whose value contains `needle`. */
async function columnsContaining(needle: string): Promise<string[]> {
  const cols = await db.$queryRaw<{ t: string; c: string }[]>`
    SELECT table_name AS t, column_name AS c FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'jsonb', 'ARRAY')
      AND table_name <> '_prisma_migrations'`;
  const hits: string[] = [];
  for (const { t, c } of cols) {
    const [row] = await db.$queryRawUnsafe<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM "${t}" WHERE position($1 in "${c}"::text) > 0`,
      needle,
    );
    if (row && row.n > 0) hits.push(`${t}.${c}`);
  }
  return hits.sort();
}

guard("POST /api/admin/gdpr/erase/:userId", () => {
  let adminId: string;

  beforeAll(async () => {
    const admin = await makeUser("admin", "admin");
    adminId = admin.id;
    vi.spyOn(adminAuth, "requireAdmin").mockResolvedValue({ userId: adminId, email: admin.email });
  });

  afterAll(async () => {
    for (const id of userIds) {
      const orgs = await db.organizationMember.findMany({ where: { userId: id }, select: { orgId: true } });
      const orgIds = orgs.map((o) => o.orgId);
      await db.user.deleteMany({ where: { id } });
      await db.project.deleteMany({ where: { organizationId: { in: orgIds } } });
      await db.organization.deleteMany({ where: { id: { in: orgIds } } });
    }
    vi.restoreAllMocks();
    await db.$disconnect().catch(() => {});
  });

  it("leaves nothing of the user outside the audit log and opaque creator ids", async () => {
    const target = await makeUser("target");
    const mate = await makeUser("mate");
    // A shared org the target helped build: its project and the teammate's
    // rule have to survive.
    await db.organizationMember.create({
      data: { orgId: mate.orgId, userId: target.id, role: "member" },
    });
    const sharedProject = await db.project.create({
      data: { organizationId: mate.orgId, ownerUserId: target.id, name: "Shared", slug: `shared-${tag()}` },
      select: { id: true },
    });
    const rule = (ownerUserId: string, ownerProjectId: string) =>
      db.knowledge.create({
        data: {
          type: "heuristic",
          scope: "project",
          visibility: "org",
          ownerUserId,
          ownerProjectId,
          triggerText: "t",
          ruleText: "r",
          tags: ["decision"],
          extractedBy: "user",
        },
        select: { id: true },
      });
    const mateRule = await rule(mate.id, sharedProject.id);
    await rule(target.id, sharedProject.id);
    const ownRule = await rule(target.id, target.projectId);

    await db.userCredential.create({ data: { userId: target.id, passwordHash: "x" } });
    await db.mCPToken.create({
      data: { userId: target.id, name: "laptop", tokenHash: tag() + tag(), scope: "personal" },
    });
    const session = await db.session.create({
      data: { userId: target.id, projectId: target.projectId, clientType: "claude_code" },
      select: { id: true },
    });
    await db.sessionEvent.create({
      data: { sessionId: session.id, eventType: "session_started", payload: { prompt: "p" } },
    });
    // The tables with no foreign key to User: nothing cascades into these.
    await db.oracleCostLedger.create({ data: { userId: target.id, day: new Date("2026-01-01") } });
    await db.skillImport.create({ data: { userId: target.id, communitySkillId: "c1" } });
    await db.knowledgeHealthSnapshot.create({
      data: {
        tenantScope: `user:${target.id}`,
        usedInLast30Days: 0,
        totalActive: 1,
        averageConfidence: 0.7,
        contradictionCount: 0,
        medianAgeDays: 1,
      },
    });
    await db.organizationInvite.create({
      data: {
        orgId: mate.orgId,
        email: target.email,
        invitedById: mate.id,
        tokenHash: tag() + tag(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await db.graphEdge.create({
      data: { sourceId: mateRule.id, targetId: mateRule.id, relation: "related_to", createdBy: target.id },
    });

    const res = await erase(target.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      mode: "deleted",
      deleted: { knowledge: 2, sessions: 1, tokens: 1, organizations: 1, projects: 1 },
    });

    expect(await db.user.findUnique({ where: { id: target.id } })).toBeNull();
    expect(await columnsContaining(target.email)).toEqual([]);
    expect(await columnsContaining(target.id)).toEqual([
      "AuditLog.payload",
      "AuditLog.targetId",
      "GraphEdge.createdBy",
    ]);
    expect(await db.organization.findUnique({ where: { id: target.orgId } })).toBeNull();
    expect(await db.knowledge.findUnique({ where: { id: ownRule.id } })).toBeNull();

    expect(await db.organization.findUnique({ where: { id: mate.orgId } })).not.toBeNull();
    expect(await db.project.findUnique({ where: { id: sharedProject.id } })).toMatchObject({
      ownerUserId: null,
    });
    expect(await db.knowledge.findUnique({ where: { id: mateRule.id } })).toMatchObject({
      ownerProjectId: sharedProject.id,
      deletedAt: null,
    });

    const audits = await db.auditLog.findMany({
      where: { action: "admin.gdpr_erase", targetId: target.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorUserId: adminId, payload: { reason: "user_request" } });
  });

  it("refuses when others would be left in an organization without an owner", async () => {
    const owner = await makeUser("owner");
    const mate = await makeUser("left-behind");
    await db.organizationMember.create({
      data: { orgId: owner.orgId, userId: mate.id, role: "admin" },
    });

    const refused = await erase(owner.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: "last_owner",
      organizations: [{ id: owner.orgId }],
    });
    expect(await db.user.findUnique({ where: { id: owner.id } })).not.toBeNull();

    await db.organizationMember.update({
      where: { orgId_userId: { orgId: owner.orgId, userId: mate.id } },
      data: { role: "owner" },
    });
    expect((await erase(owner.id)).status).toBe(200);
    expect(await db.organization.findUnique({ where: { id: owner.orgId } })).not.toBeNull();
  });

  it("needs the explicit confirmation and an existing user", async () => {
    const kept = await makeUser("kept");
    expect((await erase(kept.id, { reason: "x" })).status).toBe(400);
    expect(await db.user.findUnique({ where: { id: kept.id } })).not.toBeNull();
    expect((await erase("no-such-user")).status).toBe(404);
  });
});
