// Server-only: it reads the request's headers and a secret.
import "server-only";
import { headers } from "next/headers";
import { network } from "@/shared/config/network";
import { clientIdentityHeaders } from "./client-identity";

/** `clientIdentityHeaders` of the current request. */
export async function requestIdentityHeaders(): Promise<
  Record<string, string>
> {
  return clientIdentityHeaders({
    forwardedFor: (await headers()).get("x-forwarded-for"),
    trustedProxyHops: network.trustedProxyHops,
    secret: process.env.STOREFRONT_SERVER_SECRET,
    production: process.env.NODE_ENV === "production",
  });
}
