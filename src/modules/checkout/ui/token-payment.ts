import {
  type CardAuthentication,
  type CardToken,
  cardAuthenticationSchema,
  cardTokenSchema,
} from "@/modules/checkout/domain/card-token";
import type { PaymentQuote } from "@/modules/checkout/domain/payment-quote";
import { type FormError, PAYMENT_QUOTE_FIELDS } from "./checkout-forms";

/** How the payment page turns a card into a token, in the browser. */
export type CardTokenization =
  | { provider: "simulated" }
  /** Culqi's Custom Checkout, with its public key (`pk_…`). */
  | { provider: "culqi"; publicKey: string };

/** What paying with a token answers. Never the token of a finished attempt. */
export type TokenPaymentState = {
  formError: FormError | null;
  /** The bank wants to verify this token: do it and send it again. */
  authenticate: { tokenId: string; deviceId: string | null } | null;
  /** It may have been charged: the page must not offer to pay again. */
  pending: boolean;
};

export const INITIAL_TOKEN_PAYMENT: TokenPaymentState = {
  formError: null,
  authenticate: null,
  pending: false,
};

/**
 * Extension point of the payment step, like `PayAction` but for a token: the
 * `/checkout/pago` route passes the orders module's `payWithTokenAction`.
 */
export type TokenPayAction = (
  previous: TokenPaymentState,
  formData: FormData,
) => Promise<TokenPaymentState>;

const TOKEN_FIELDS = {
  tokenId: "cardToken",
  deviceId: "cardDevice",
  authentication: "cardAuthentication",
  acceptTerms: "acceptTerms",
} as const;

/** Everything the server gets: no field of the card is in it. */
export function tokenPaymentData(
  token: { tokenId: string; deviceId: string | null },
  quote: PaymentQuote,
  authentication: CardAuthentication | null = null,
): FormData {
  const data = new FormData();
  data.set(TOKEN_FIELDS.tokenId, token.tokenId);
  data.set(TOKEN_FIELDS.deviceId, token.deviceId ?? "");
  data.set(
    TOKEN_FIELDS.authentication,
    authentication ? JSON.stringify(authentication) : "",
  );
  // The form checked it before asking for a token.
  data.set(TOKEN_FIELDS.acceptTerms, "si");
  data.set(PAYMENT_QUOTE_FIELDS.total, String(quote.total));
  data.set(PAYMENT_QUOTE_FIELDS.fingerprint, quote.fingerprint);
  return data;
}

function parseAuthentication(text: string): CardAuthentication | null {
  try {
    return cardAuthenticationSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The posted token; null when it is malformed or the terms are missing. */
export function readCardToken(formData: FormData): CardToken | null {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  if (text(TOKEN_FIELDS.acceptTerms) !== "si") return null;
  const parsed = cardTokenSchema.safeParse({
    tokenId: text(TOKEN_FIELDS.tokenId),
    deviceId: text(TOKEN_FIELDS.deviceId) || null,
    authentication: parseAuthentication(text(TOKEN_FIELDS.authentication)),
  });
  return parsed.success ? parsed.data : null;
}
