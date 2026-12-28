import { isIP } from "node:net";
import { trustedForwardedAddress } from "@/shared/lib/client-address";

export type ClientIdentityInput = {
  /** The request's `x-forwarded-for`. */
  forwardedFor: string | null;
  trustedProxyHops: number;
  /** STOREFRONT_SERVER_SECRET, the same value as in the API. */
  secret: string | undefined;
  production: boolean;
};

/**
 * Tells Medusa which customer a server-side request is for, so its per-IP
 * limits count customers and not this server (API ADR 0004, point 8). Medusa
 * believes the address only next to the shared secret.
 *
 * An address that no trusted proxy vouches for is never forwarded. Production
 * then sends the secret alone: Medusa skips its per-IP limits and warns the
 * owner, better than every customer sharing one count. Development has no
 * proxy, so the client is this machine. Throws without the secret in
 * production.
 */
export function clientIdentityHeaders({
  forwardedFor,
  trustedProxyHops,
  secret: rawSecret,
  production,
}: ClientIdentityInput): Record<string, string> {
  const secret = rawSecret?.trim();
  if (!secret) {
    if (production) {
      throw new Error("STOREFRONT_SERVER_SECRET is required in production.");
    }
    return {};
  }
  const trusted = trustedForwardedAddress(forwardedFor, trustedProxyHops);
  const address =
    trusted && isIP(trusted) ? trusted : production ? null : "127.0.0.1";
  return {
    "x-storefront-secret": secret,
    ...(address && { "x-forwarded-for": address }),
  };
}
