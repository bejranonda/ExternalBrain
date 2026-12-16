/**
 * The origin for links this instance puts in an email: `AUTH_URL`, or null.
 *
 * Never the request's Host header. A reset or invite link carries a live
 * token, and a Host the client chose would mail that token to a real user
 * inside a link to someone else's server. When this is null, the caller
 * sends no email and says why in the log (KNOWN_ISSUES §0bb).
 */
export function emailLinkOrigin(): string | null {
  return process.env.AUTH_URL?.trim().replace(/\/$/, "") || null;
}
