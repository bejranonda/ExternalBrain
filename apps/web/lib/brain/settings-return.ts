/**
 * Where a signed-out visitor to /settings/* goes, and how the page they asked
 * for survives the sign-in. A layout never sees the URL it renders for, so
 * `proxy.ts` copies the pathname into a request header and the settings
 * layout reads it back. Every sunset notice email links /settings/data; with
 * a hard-coded callback those visitors landed on Tokens instead
 * (`KNOWN_ISSUES §0bc`, 2026-12-01).
 */
export const REQUESTED_PATH_HEADER = "x-brain-requested-path";

const FALLBACK = "/settings/tokens";

// Shape allowlist rather than escaping: only plain settings paths come back,
// so no query string, "..", "//" or backslash can reach the callback.
const SETTINGS_PATH = /^\/settings(\/[a-z0-9-]+)*\/?$/;

export function settingsSignInHref(requested: string | null | undefined): string {
  const path = requested && SETTINGS_PATH.test(requested) ? requested : FALLBACK;
  return `/signin?callbackUrl=${path}`;
}
