/**
 * MCP token authentication.
 *
 * Tokens are stored as SHA-256 hashes in the DB. The raw token is shown to
 * the user exactly once at creation time.
 */
import { hashSecret } from "@brain/core/secret-hash";
import { createHash } from "node:crypto";
import { db } from "@brain/db";

export interface AuthContext {
  userId: string;
  teamId: string | null;
  scope: "personal" | "team";
  tokenId: string;
  // Phase 3c: org/project scoping. null = any project the user has access to.
  organizationId: string | null;
  projectId: string | null;
  /** Allow-list of capability slugs. EMPTY = unrestricted. See @brain/core. */
  capabilities: string[];
}

/** The credential itself was refused. Anything else `authenticate` throws is an outage. */
export class InvalidTokenError extends Error {
  override name = "InvalidTokenError";
}

export async function authenticate(
  rawToken: string | undefined,
): Promise<AuthContext> {
  if (!rawToken) {
    throw new InvalidTokenError(
      "Missing BRAIN_MCP_TOKEN. Create one at https://brain.example/settings/tokens",
    );
  }
  const tokenHash = hashSecret(rawToken);
  const token = await db.mCPToken.findUnique({
    where: { tokenHash },
  });
  if (!token || token.revokedAt) throw new InvalidTokenError("Invalid token");
  // Honor the grace-period rotation cutover. A token with scheduledRevokeAt in
  // the past is effectively revoked even before the worker tick cleans it up.
  if (token.scheduledRevokeAt && token.scheduledRevokeAt.getTime() <= Date.now()) {
    throw new InvalidTokenError("Invalid token");
  }
  if (token.expiresAt && token.expiresAt < new Date()) {
    throw new InvalidTokenError("Token expired");
  }

  await db.mCPToken.update({
    where: { id: token.id },
    data: { lastUsedAt: new Date() },
  });

  return {
    userId: token.userId,
    teamId: token.teamId,
    scope: token.scope as "personal" | "team",
    tokenId: token.id,
    organizationId: token.organizationId ?? null,
    projectId: token.projectId ?? null,
    capabilities: token.capabilities ?? [],
  };
}
