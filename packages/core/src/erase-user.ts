/**
 * Permanently remove a user (GDPR erasure).
 *
 * Deleting the User row is what makes the schema's `onDelete: Cascade` rules
 * fire: they run on DELETE and never on UPDATE, which is why anonymising the
 * row left every rule, session, password and token behind (KNOWN_ISSUES §0bg).
 * What the cascade cannot reach is handled here first: rows that hold the user
 * id as a plain string, and the organizations only this user belonged to
 * (`Project.organization` is Restrict, so projects go before their org).
 *
 * `AuditLog` is append-only and stays, including any text in its payloads.
 */
import type { PrismaClient } from "@brain/db";

export type EraseUserOutcome =
  | {
      ok: true;
      deleted: {
        knowledge: number;
        sessions: number;
        tokens: number;
        organizations: number;
        projects: number;
      };
    }
  | { ok: false; error: "not_found" }
  /** Others would be left in these organizations with nobody able to run them. */
  | { ok: false; error: "last_owner"; organizations: { id: string; name: string }[] };

export async function eraseUser(db: PrismaClient, userId: string): Promise<EraseUserOutcome> {
  return db.$transaction(
    async (tx): Promise<EraseUserOutcome> => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
      if (!user) return { ok: false, error: "not_found" };

      const memberships = await tx.organizationMember.findMany({
        where: { userId },
        select: {
          role: true,
          organization: {
            select: {
              id: true,
              name: true,
              members: { where: { userId: { not: userId } }, select: { role: true } },
            },
          },
        },
      });
      const ownerless = memberships.filter(
        (m) =>
          m.role === "owner" &&
          m.organization.members.length > 0 &&
          !m.organization.members.some((other) => other.role === "owner"),
      );
      if (ownerless.length > 0) {
        return {
          ok: false,
          error: "last_owner",
          organizations: ownerless.map(({ organization: { id, name } }) => ({ id, name })),
        };
      }
      const soleOrgIds = memberships
        .filter((m) => m.organization.members.length === 0)
        .map((m) => m.organization.id);

      const [knowledge, sessions, tokens] = await Promise.all([
        tx.knowledge.count({ where: { ownerUserId: userId } }),
        tx.session.count({ where: { userId } }),
        tx.mCPToken.count({ where: { userId } }),
      ]);

      const projects = await tx.project.deleteMany({
        where: { organizationId: { in: soleOrgIds } },
      });
      const organizations = await tx.organization.deleteMany({ where: { id: { in: soleOrgIds } } });
      await tx.project.updateMany({ where: { ownerUserId: userId }, data: { ownerUserId: null } });
      await tx.organizationInvite.deleteMany({
        where: { email: { equals: user.email, mode: "insensitive" } },
      });
      await tx.oracleCostLedger.deleteMany({ where: { userId } });
      await tx.skillImport.deleteMany({ where: { userId } });
      await tx.knowledgeHealthSnapshot.deleteMany({ where: { tenantScope: `user:${userId}` } });
      await tx.user.delete({ where: { id: userId } });

      return {
        ok: true,
        deleted: {
          knowledge,
          sessions,
          tokens,
          organizations: organizations.count,
          projects: projects.count,
        },
      };
    },
    // An account with years of session events takes longer than the 5 s default.
    { timeout: 60_000 },
  );
}
