/** Medusa's default session cookie name (`sessionOptions.name`). */
export const MEDUSA_SESSION_COOKIE = "connect.sid";

/** Forwards a customer's Medusa session on a server-side request. */
export function sessionHeaders(token: string) {
  return { cookie: `${MEDUSA_SESSION_COOKIE}=${token}` };
}
