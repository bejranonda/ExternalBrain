import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import proxy, { config } from "@/proxy";
import { REQUESTED_PATH_HEADER, settingsSignInHref } from "./settings-return";

describe("settingsSignInHref", () => {
  it("returns to the settings page that was asked for", () => {
    expect(settingsSignInHref("/settings/data")).toBe("/signin?callbackUrl=/settings/data");
    expect(settingsSignInHref("/settings/org")).toBe("/signin?callbackUrl=/settings/org");
    expect(settingsSignInHref("/settings")).toBe("/signin?callbackUrl=/settings");
  });

  it("falls back to Tokens when the path is missing or not a plain settings path", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "/",
      "//evil.example.com",
      "/settings/../admin",
      "/settings//evil.example.com",
      "/settings/\\evil.example.com",
      "/settings/data?next=https://evil.example.com",
      "/settingsx",
      "https://evil.example.com/settings/data",
    ]) {
      expect(settingsSignInHref(bad)).toBe("/signin?callbackUrl=/settings/tokens");
    }
  });
});

// The layout can only read what the proxy forwards. If the matcher loses
// /settings, every signed-out visitor silently falls back to Tokens again.
describe("proxy → settings layout hand-over", () => {
  it("runs the proxy on /settings/*", () => {
    expect(config.matcher).toContain("/settings/:path*");
  });

  it("forwards the requested path, replacing a client-sent value", async () => {
    const req = new NextRequest("https://brain.example/settings/data", {
      headers: { [REQUESTED_PATH_HEADER]: "/settings/org" },
    });
    const res = await proxy(req);
    expect(res.status).toBe(200);
    // NextResponse.next({ request: { headers } }) carries overrides as
    // x-middleware-request-<name> on the response; Next applies them.
    expect(res.headers.get(`x-middleware-request-${REQUESTED_PATH_HEADER}`)).toBe("/settings/data");
    expect(res.headers.get("x-ratelimit-limit")).toBeNull();
  });
});
