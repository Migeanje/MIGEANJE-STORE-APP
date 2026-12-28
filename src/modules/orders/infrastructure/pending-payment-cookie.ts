// The cart whose last payment had no clear answer. Server-only: Server
// Components read it, server actions write it.
import "server-only";
import { cookies } from "next/headers";
import { cartIdSchema } from "@/modules/cart/domain/cart";

export const PENDING_PAYMENT_COOKIE = "mg_pending_payment";

const TEN_MINUTES_IN_SECONDS = 60 * 10;

/**
 * Ten minutes: the API may still be charging while its payment session says
 * nothing yet. After that the session alone tells whether money moved.
 */
export function pendingPaymentCookieOptions(
  production = process.env.NODE_ENV === "production",
) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: production,
    path: "/",
    maxAge: TEN_MINUTES_IN_SECONDS,
  } as const;
}

/** Whether this browser just had an uncertain payment for this cart. */
export async function isPaymentUncertain(cartId: string): Promise<boolean> {
  return (await cookies()).get(PENDING_PAYMENT_COOKIE)?.value === cartId;
}

/** Remembers it (only from a server action). */
export async function rememberUncertainPayment(cartId: string): Promise<void> {
  (await cookies()).set(
    PENDING_PAYMENT_COOKIE,
    cartIdSchema.parse(cartId),
    pendingPaymentCookieOptions(),
  );
}
