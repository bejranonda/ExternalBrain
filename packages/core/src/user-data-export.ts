/**
 * A user's data as one document (docs/SUNSET.md, PRIVACY §5).
 *
 * `buildUserDataBundle` is the full GDPR bundle — the operator's
 * `/api/admin/gdpr/export/[userId]`, the user's own `/api/me/export` and, after
 * an instance has closed, `pnpm --filter @brain/worker export:user` against the
 * restored final dump all hand out this same document, so what an operator
 * sends on a late request is exactly what the user could have downloaded.
 * `importUserData` (apps/web) reads it back into another instance.
 */
import {
  db,
  type AutoskillProposal,
  type Feedback,
  type OracleCostLedger,
  type PeerCard,
  type Prisma,
  type Session,
  type SessionEvent,
  type SessionKnowledgeApplication,
  type Skill,
  type User,
} from "@brain/db";

export const EXPORT_FORMAT = "external-brain-export";
export const EXPORT_VERSION = 1;

// No embedding: a vector derived from the text, not independently personal,
// and it would dominate the file.
const KNOWLEDGE_SELECT = {
  id: true, type: true, scope: true, ownerUserId: true, ownerProjectId: true,
  triggerText: true, ruleText: true, rationale: true, instead: true,
  tags: true, confidence: true, successCount: true,
  failureCount: true, usageCount: true, decayScore: true,
  framework: true, language: true, visibility: true, createdAt: true,
  confirmedAt: true, lastUsedAt: true, deletedAt: true,
  parentKnowledgeId: true, extractedBy: true,
} satisfies Prisma.KnowledgeSelect;

// No tokenHash: a one-way hash of a credential holds no personal data and
// would hand out a brute-force target.
const TOKEN_SELECT = {
  id: true, name: true, scope: true, teamId: true,
  createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true,
} satisfies Prisma.MCPTokenSelect;

export interface UserDataBundle {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  source: string | null;
  user: User;
  projects: { id: string; name: string }[];
  knowledge: Prisma.KnowledgeGetPayload<{ select: typeof KNOWLEDGE_SELECT }>[];
  sessions: Session[];
  sessionEvents: SessionEvent[];
  skills: Skill[];
  peerCards: PeerCard[];
  autoskillProposals: AutoskillProposal[];
  feedback: Feedback[];
  mcpTokens: Prisma.MCPTokenGetPayload<{ select: typeof TOKEN_SELECT }>[];
  costLedger: OracleCostLedger[];
  sessionKnowledgeApplications: SessionKnowledgeApplication[];
}

export async function buildUserDataBundle(userId: string): Promise<UserDataBundle | null> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) return null;

  const [
    knowledge,
    sessions,
    sessionEvents,
    skills,
    peerCards,
    autoskillProposals,
    feedback,
    mcpTokens,
    costLedger,
    sessionKnowledgeApplications,
  ] = await Promise.all([
    db.knowledge.findMany({
      where: { ownerUserId: userId },
      select: KNOWLEDGE_SELECT,
      orderBy: { createdAt: "asc" },
    }),
    db.session.findMany({ where: { userId } }),
    db.sessionEvent.findMany({ where: { session: { userId } } }),
    db.skill.findMany({ where: { ownerUserId: userId } }),
    db.peerCard.findMany({ where: { ownerUserId: userId } }),
    db.autoskillProposal.findMany({ where: { userId } }),
    db.feedback.findMany({ where: { userId } }),
    db.mCPToken.findMany({ where: { userId }, select: TOKEN_SELECT }),
    db.oracleCostLedger.findMany({ where: { userId } }),
    db.sessionKnowledgeApplication.findMany({ where: { session: { userId } } }),
  ]);

  const projectIds = [...new Set(knowledge.map((k) => k.ownerProjectId).filter((id): id is string => !!id))];
  const projects = projectIds.length
    ? await db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } })
    : [];

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    source: process.env.BRAIN_PUBLIC_HOSTNAME?.trim() || null,
    user,
    projects,
    knowledge,
    sessions,
    sessionEvents,
    skills,
    peerCards,
    autoskillProposals,
    feedback,
    mcpTokens,
    costLedger,
    sessionKnowledgeApplications,
  };
}

/**
 * The live rules as Markdown, grouped by project — for pasting into
 * CLAUDE.md / AGENTS.md. Retired rows are left out; they are in the JSON.
 */
export function renderKnowledgeMarkdown(bundle: UserDataBundle): string {
  const live = bundle.knowledge.filter((k) => k.deletedAt === null);
  const projectName = new Map(bundle.projects.map((p) => [p.id, p.name]));
  const groups = new Map<string, typeof live>();
  for (const k of live) {
    const name = (k.ownerProjectId && projectName.get(k.ownerProjectId)) || "Personal";
    groups.set(name, [...(groups.get(name) ?? []), k]);
  }
  const indent = (s: string) => s.trim().replace(/\n/g, "\n    ");
  const lines = [
    "# External Brain — knowledge export",
    "",
    `Exported ${bundle.exportedAt.slice(0, 10)}${bundle.source ? ` from ${bundle.source}` : ""} for ${bundle.user.email} — ${live.length} rules.`,
    "",
    "Paste what you want to keep into CLAUDE.md or AGENTS.md. To move the rules into another",
    "External Brain, download the JSON export instead and use Settings → Your data → Import there.",
  ];
  for (const [name, rows] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push("", `## ${name}`, "");
    for (const k of [...rows].sort((a, b) => b.confidence - a.confidence)) {
      const verb = k.type === "anti_principle" ? "Avoid" : "When";
      lines.push(`- **${verb}** ${indent(k.triggerText)}: ${indent(k.ruleText)}`);
      if (k.rationale) lines.push(`  - Why: ${indent(k.rationale)}`);
      if (k.instead) lines.push(`  - Instead: ${indent(k.instead)}`);
      lines.push(`  - _${k.type} · confidence ${k.confidence.toFixed(2)}${k.tags.length ? ` · ${k.tags.join(", ")}` : ""}_`);
    }
  }
  return lines.join("\n") + "\n";
}
