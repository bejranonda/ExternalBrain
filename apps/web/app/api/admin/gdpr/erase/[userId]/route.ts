/**
 * POST /api/admin/gdpr/erase/[userId] — permanently delete a user.
 *
 * Body: { confirm: true, reason: string }
 *   `confirm` is a required explicit acknowledgement — prevents fat-finger
 *   erasures from scripts that omit the field.
 *   `reason` is captured as proof of lawful basis (e.g. "user_request",
 *   "right_to_erasure", "court_order") and stored in the audit log.
 *
 * What goes and what stays: `eraseUser` in @brain/core and docs/PRIVACY.md §5.
 * 409 `last_admin` / `last_owner` when the instance or a shared organization
 * would be left with nobody in charge.
 */
import { db } from "@brain/db";
import { z } from "zod";
import { authErrorResponse } from "@/lib/brain/auth";
import { requireAdmin } from "@/lib/brain/admin-auth";
import { eraseUser, writeAudit } from "@brain/core";
import { auditIpFrom } from "@/lib/brain/client-ip";

const eraseSchema = z.object({
  confirm: z.literal(true),
  reason: z.string().min(1).max(500),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ userId: string }> },
): Promise<Response> {
  try {
    const { userId: actorId } = await requireAdmin();
    const { userId } = await params;

    const body = eraseSchema.parse(await req.json());

    const target = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    if (!target) {
      return Response.json({ error: "not_found" }, { status: 404 });
    }

    // Refuse to erase the last admin — same guard as role demotion.
    if (target.role === "admin") {
      const adminCount = await db.user.count({ where: { role: "admin" } });
      if (adminCount <= 1) {
        return Response.json(
          { error: "last_admin", hint: "Cannot erase the last admin. Promote another admin first." },
          { status: 409 },
        );
      }
    }

    const outcome = await eraseUser(db, userId);
    if (!outcome.ok) {
      if (outcome.error === "not_found") {
        return Response.json({ error: "not_found" }, { status: 404 });
      }
      return Response.json(
        {
          error: "last_owner",
          organizations: outcome.organizations,
          hint: "Other people belong to these organizations. Make one of them an owner first.",
        },
        { status: 409 },
      );
    }

    await writeAudit({
      actorUserId: actorId,
      action: "admin.gdpr_erase",
      targetType: "user",
      targetId: userId,
      payload: { userId, reason: body.reason, deleted: outcome.deleted },
      ip: auditIpFrom(req.headers),
      userAgent: req.headers.get("user-agent") ?? null,
    });

    return Response.json({ ok: true, mode: "deleted", deleted: outcome.deleted });
  } catch (err) {
    return authErrorResponse(err);
  }
}
