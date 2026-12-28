// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clientIdentityHeaders } from "./client-identity";

const SECRET = "s".repeat(32);

describe("clientIdentityHeaders", () => {
  it("names the client address a trusted proxy saw, with the secret", () => {
    expect(
      clientIdentityHeaders({
        forwardedFor: "10.0.0.9, 190.12.3.4",
        trustedProxyHops: 1,
        secret: SECRET,
        production: true,
      }),
    ).toEqual({
      "x-storefront-secret": SECRET,
      "x-forwarded-for": "190.12.3.4",
    });
  });

  it("never forwards an address that is not trusted or not an IP", () => {
    const headers = (forwardedFor: string, trustedProxyHops: number) =>
      clientIdentityHeaders({
        forwardedFor,
        trustedProxyHops,
        secret: SECRET,
        production: true,
      });

    // Only the credential: the API skips its per-IP limits and warns the owner.
    expect(headers("190.12.3.4", 0)).toEqual({ "x-storefront-secret": SECRET });
    expect(headers("not-an-ip", 1)).toEqual({ "x-storefront-secret": SECRET });
  });

  it("uses the local address in development, where there is no proxy", () => {
    expect(
      clientIdentityHeaders({
        forwardedFor: null,
        trustedProxyHops: 0,
        secret: SECRET,
        production: false,
      }),
    ).toEqual({
      "x-storefront-secret": SECRET,
      "x-forwarded-for": "127.0.0.1",
    });
  });

  it("sends nothing without the secret in development, and refuses in production", () => {
    const base = { forwardedFor: null, trustedProxyHops: 0, secret: " " };

    expect(clientIdentityHeaders({ ...base, production: false })).toEqual({});
    expect(() => clientIdentityHeaders({ ...base, production: true })).toThrow(
      "STOREFRONT_SERVER_SECRET is required in production",
    );
  });
});
