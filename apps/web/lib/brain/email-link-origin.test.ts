/**
 * Emailed links come from AUTH_URL, never from the request's Host header
 * (KNOWN_ISSUES §0bb). Each request below arrives with a forged Host; with
 * AUTH_URL unset, a reset or invite link built from it would mail a live
 * token to a real user inside a link to the forger's server.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { db } from "@brain/db";
import { ensurePersonalOrg } from "@brain/core";
import * as authLib from "@/lib/brain/auth";
import { emailLinkOrigin } from "./email-link-origin";

const sent = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock("@brain/core", async (orig) => ({
  ...(await orig<typeof import("@brain/core")>()),
  sendEmail: vi.fn(async (args: { text: string }) => {
    sent.texts.push(args.text);
    return { ok: true, messageId: "test" };
  }),
}));
vi.mock("next/headers", async (orig) => ({
  ...(await orig<typeof import("next/headers")>()),
  headers: vi.fn(async () => new Headers({ "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250)}` })),
}));

const { POST: forgotPassword } = await import("@/app/api/auth/forgot-password/route");
const { POST: createInvite } = await import("@/app/api/orgs/[orgId]/invites/route");

const FORGED = "https://attacker.example";
const PUBLIC = "https://brain.example.test";

const emailOn = (authUrl: string | null) => {
  process.env.EMAIL_PROVIDER = "resend";
  process.env.EMAIL_API_KEY = "test-key";
  if (authUrl) process.env.AUTH_URL = authUrl;
  else delete process.env.AUTH_URL;
};
const reset = () => {
  process.env.EMAIL_PROVIDER = "disabled";
  delete process.env.EMAIL_API_KEY;
  delete process.env.AUTH_URL;
  sent.texts.length = 0;
};

describe("emailLinkOrigin", () => {
  afterEach(reset);
  it("is AUTH_URL without a trailing slash, or null", () => {
    process.env.AUTH_URL = `${PUBLIC}/`;
    expect(emailLinkOrigin()).toBe(PUBLIC);
    process.env.AUTH_URL = "  ";
    expect(emailLinkOrigin()).toBeNull();
    delete process.env.AUTH_URL;
    expect(emailLinkOrigin()).toBeNull();
  });
});

const dbReachable = await db.user.count().then(() => true).catch(() => false);
const guard = dbReachable ? describe : describe.skip;

guard("emailed links ignore a forged Host", () => {
  const tag = randomBytes(5).toString("hex");
  const email = `links-${tag}@test.local`;
  let userId: string;
  let orgId: string;

  beforeAll(async () => {
    userId = (await db.user.create({ data: { email } })).id;
    ({ orgId } = await ensurePersonalOrg(db, userId));
  });
  afterEach(() => {
    reset();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.organizationInvite.deleteMany({ where: { orgId } });
    await db.passwordResetToken.deleteMany({ where: { userId } });
    await db.auditLog.deleteMany({ where: { OR: [{ actorUserId: userId }, { targetId: userId }] } });
    await db.organizationMember.deleteMany({ where: { orgId } });
    await db.project.deleteMany({ where: { organizationId: orgId } });
    await db.organization.delete({ where: { id: orgId } });
    await db.user.delete({ where: { id: userId } });
  });

  const forgot = () =>
    forgotPassword(
      new Request(`${FORGED}/api/auth/forgot-password`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      }),
    );
  const invite = async () => {
    vi.spyOn(authLib, "getCurrentUserId").mockResolvedValue(userId);
    const res = await createInvite(
      new Request(`${FORGED}/api/orgs/${orgId}/invites`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `invitee-${tag}-${sent.texts.length}-${Date.now()}@test.local` }),
      }),
      { params: Promise.resolve({ orgId }) },
    );
    expect(res.status).toBe(201);
    return (await res.json()) as { link: string; emailSent: boolean };
  };

  it("password reset: emails an AUTH_URL link, whatever Host the request carried", async () => {
    emailOn(PUBLIC);
    expect((await forgot()).status).toBe(200);
    expect(sent.texts).toHaveLength(1);
    expect(sent.texts[0]).toContain(`${PUBLIC}/reset-password?token=`);
    expect(sent.texts[0]).not.toContain("attacker.example");
  });

  it("password reset: sends nothing without AUTH_URL, and still answers the generic 200", async () => {
    emailOn(null);
    const res = await forgot();
    expect(res.status).toBe(200);
    expect(sent.texts).toHaveLength(0);
  });

  it("invite: emails an AUTH_URL link, whatever Host the request carried", async () => {
    emailOn(PUBLIC);
    const body = await invite();
    expect(body.emailSent).toBe(true);
    expect(sent.texts).toHaveLength(1);
    expect(sent.texts[0]).toContain(`${PUBLIC}/accept-invite?token=`);
    expect(sent.texts[0]).not.toContain("attacker.example");
    expect(body.link.startsWith(`${PUBLIC}/accept-invite?token=`)).toBe(true);
  });

  it("invite: without AUTH_URL, no email; the link goes back to the admin who asked", async () => {
    emailOn(null);
    const body = await invite();
    expect(body.emailSent).toBe(false);
    expect(sent.texts).toHaveLength(0);
    expect(body.link.startsWith(`${FORGED}/accept-invite?token=`)).toBe(true);
  });
});
