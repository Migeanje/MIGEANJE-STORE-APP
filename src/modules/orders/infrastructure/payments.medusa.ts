import * as z from "zod";
import { limaDate } from "@/modules/checkout/domain/delivery";
import type {
  CheckoutPayments,
  PaymentDecline,
  PaymentOutcome,
} from "@/modules/orders/application/ports";
import { formatOrderNumber } from "@/modules/orders/domain/order";
import {
  type MedusaClient,
  MedusaRequestError,
} from "@/shared/lib/medusa/client";
import { fromMajorUnits } from "@/shared/lib/money";

/*
 * Paying a Medusa cart with Culqi (API ADR 0005 and its F3b amendments). The
 * charge happens inside `complete`, in the API, which also guards against a
 * second charge. This side decides what to tell the customer, and one rule
 * wins over the rest: unless it is certain that nothing was charged, the
 * answer is "pending", never an invitation to pay again.
 */

const PROVIDER_ID = "pp_culqi_culqi";
/** The API may look charges up at Culqi before and after charging. */
const COMPLETE_TIMEOUT_MS = 90_000;

const DECLINES = [
  "declined",
  "check_card",
  "try_again",
  "authentication_failed",
] as const satisfies readonly PaymentDecline[];

const sessionSchema = z.object({
  id: z.string(),
  provider_id: z.string(),
  status: z.string(),
  data: z
    .object({
      amount_cents: z.number().nullish(),
      charge_status: z.string().nullish(),
      decline_reason: z.string().nullish(),
    })
    .nullish(),
});
type Session = z.infer<typeof sessionSchema>;

const collectionSchema = z.object({
  id: z.string(),
  payment_sessions: z.array(sessionSchema).nullish(),
});
const collectionAnswerSchema = z.object({
  payment_collection: collectionSchema,
});
const cartSchema = z.object({
  cart: z.object({
    completed_at: z.string().nullable(),
    /** In major units. */
    total: z.number(),
    payment_collection: collectionSchema.nullish(),
  }),
});
type PayableCart = z.infer<typeof cartSchema>["cart"];

const completionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("order"),
    order: z.object({
      id: z.string(),
      display_id: z.number(),
      created_at: z.string(),
    }),
  }),
  z.object({ type: z.literal("cart") }),
]);
const optionsSchema = z.object({
  shipping_options: z.array(z.object({ id: z.string() })),
});
const anything = z.unknown();

function culqiSession(
  collection: z.infer<typeof collectionSchema> | null | undefined,
): Session | undefined {
  return collection?.payment_sessions?.find(
    ({ provider_id }) => provider_id === PROVIDER_ID,
  );
}

/** Money may have moved without an order: only the owner can settle it. */
function mayBeCharged(session: Session): boolean {
  return (
    ["authorized", "captured"].includes(session.status) ||
    ["unknown", "captured"].includes(session.data?.charge_status ?? "")
  );
}

/** One structured line, without the token or personal data. */
function logPayment(event: string, details: Record<string, unknown>) {
  console.error(JSON.stringify({ event, ...details }));
}

export type MedusaCheckoutPaymentsDeps = {
  client: MedusaClient;
  /** Who is paying, for Medusa's per-IP limit of attempts. */
  clientHeaders: () => Promise<Record<string, string>>;
};

export function createMedusaCheckoutPayments({
  client,
  clientHeaders,
}: MedusaCheckoutPaymentsDeps): CheckoutPayments {
  async function readCart(cartId: string): Promise<PayableCart> {
    const { cart } = await client.get(`/store/carts/${cartId}`, {
      schema: cartSchema,
      query: {
        fields:
          "id,completed_at,total,*payment_collection,*payment_collection.payment_sessions",
      },
    });
    return cart;
  }

  /**
   * The cart keeps the shipping price of the day it was chosen. Choosing the
   * same option again brings today's, which is the one the customer saw.
   */
  async function repriceShipping(cartId: string): Promise<PayableCart> {
    const { shipping_options } = await client.get("/store/shipping-options", {
      schema: optionsSchema,
      query: { cart_id: cartId },
    });
    const [option] = shipping_options;
    if (option && shipping_options.length === 1) {
      await client.post(`/store/carts/${cartId}/shipping-methods`, {
        schema: anything,
        body: { option_id: option.id },
      });
    }
    return readCart(cartId);
  }

  /** A session for exactly this total that accepts a token. */
  async function openSession(cartId: string, cart: PayableCart, total: number) {
    let collection = cart.payment_collection;
    if (!collection) {
      const answer = await client.post("/store/payment-collections", {
        schema: collectionAnswerSchema,
        body: { cart_id: cartId },
      });
      collection = answer.payment_collection;
    }
    const current = culqiSession(collection);
    if (
      current?.data?.amount_cents === total &&
      ["pending", "error", "requires_more"].includes(current.status)
    ) {
      return { collectionId: collection.id, sessionId: current.id };
    }
    const { payment_collection } = await client.post(
      `/store/payment-collections/${collection.id}/payment-sessions`,
      {
        schema: collectionAnswerSchema,
        body: { provider_id: PROVIDER_ID },
      },
    );
    const session = culqiSession(payment_collection);
    if (session?.data?.amount_cents !== total) {
      throw new Error("Medusa opened no payment session for this total.");
    }
    return { collectionId: collection.id, sessionId: session.id };
  }

  async function complete(
    cartId: string,
    headers: Record<string, string>,
  ): Promise<PaymentOutcome | null> {
    const answer = await client.post(`/store/carts/${cartId}/complete`, {
      schema: completionSchema,
      body: {},
      headers,
      timeoutMs: COMPLETE_TIMEOUT_MS,
    });
    if (answer.type !== "order") return null;
    const { id, display_id, created_at } = answer.order;
    const year = Number(limaDate(new Date(created_at)).slice(0, 4));
    return {
      kind: "placed",
      orderId: id,
      number: formatOrderNumber(year, display_id),
    };
  }

  /**
   * After no clear answer. The session may still show an earlier attempt, so
   * nothing in it counts as this one's result: only an order does.
   */
  async function afterNoAnswer(
    cartId: string,
    headers: Record<string, string>,
  ): Promise<PaymentOutcome> {
    try {
      const cart = await readCart(cartId);
      // Completing a completed cart answers its order and charges nothing.
      if (cart.completed_at !== null) {
        return (await complete(cartId, headers)) ?? { kind: "pending" };
      }
    } catch {
      // Still unknown.
    }
    return { kind: "pending" };
  }

  /** After Medusa refused: the session tells why (every reason is a 400). */
  async function afterRefusal(
    cartId: string,
    attempt: { sessionId: string; authenticated: boolean },
    code: string | null,
  ): Promise<PaymentOutcome> {
    let session: Session | undefined;
    try {
      session = culqiSession((await readCart(cartId)).payment_collection);
    } catch {
      return { kind: "pending" };
    }
    // Medusa replaces a session only when it gives a charge back: money moved,
    // so "nothing was charged" would be false.
    const replaced = session?.id !== attempt.sessionId;
    if (replaced || (session && mayBeCharged(session))) {
      logPayment("payment_pending", {
        cartId,
        sessionId: attempt.sessionId,
        replaced,
        status: session?.status ?? null,
        chargeStatus: session?.data?.charge_status ?? null,
      });
      return { kind: "pending" };
    }
    const status = session?.data?.charge_status;
    if (status === "requires_3ds") {
      // The API could not check for an earlier charge and sent nothing.
      if (session?.data?.decline_reason === "try_again") {
        return { kind: "declined", reason: "try_again" };
      }
      // One verification per token, or the page would go round in circles.
      return attempt.authenticated
        ? { kind: "declined", reason: "authentication_failed" }
        : { kind: "authenticate" };
    }
    if (status === "declined" || status === "failed") {
      const reason = DECLINES.find(
        (known) => known === session?.data?.decline_reason,
      );
      return { kind: "declined", reason: reason ?? "try_again" };
    }
    logPayment("payment_refused", { cartId, code });
    return { kind: "refused" };
  }

  async function isCompleted(cartId: string): Promise<boolean> {
    try {
      return (await readCart(cartId)).completed_at !== null;
    } catch (error) {
      // An old cookie of a cart that is gone.
      if (error instanceof MedusaRequestError && error.status === 404) {
        return false;
      }
      throw error;
    }
  }

  return {
    isCompleted,

    async placedOrder(cartId) {
      if (!(await isCompleted(cartId))) return null;
      try {
        // Completing a completed cart answers its order and charges nothing,
        // but it counts as an attempt: it can answer 429.
        const outcome = await complete(cartId, await clientHeaders());
        if (outcome?.kind === "placed") {
          return { orderId: outcome.orderId, number: outcome.number };
        }
      } catch (error) {
        logPayment("placed_order_unread", {
          cartId,
          failure: error instanceof Error ? error.message : "unknown error",
        });
      }
      return "unconfirmed";
    },

    async isPending(cartId) {
      const session = culqiSession((await readCart(cartId)).payment_collection);
      return session !== undefined && mayBeCharged(session);
    },

    async pay({ cartId, email, total, token }) {
      let cart = await readCart(cartId);
      if (fromMajorUnits(cart.total) !== total) {
        cart = await repriceShipping(cartId);
      }
      const medusaTotal = fromMajorUnits(cart.total);
      if (medusaTotal !== total) {
        // Never charge what the customer did not see.
        throw new Error(
          `Medusa would charge ${medusaTotal}, the customer saw ${total}.`,
        );
      }
      // Before the token: failing here charges nothing.
      const headers = await clientHeaders();
      const { collectionId, sessionId } = await openSession(
        cartId,
        cart,
        total,
      );
      await client.post(
        `/store/payment-collections/${collectionId}/payment-sessions/${sessionId}`,
        {
          schema: anything,
          body: {
            client_data: {
              token_id: token.tokenId,
              email,
              ...(token.deviceId && {
                device_finger_print_id: token.deviceId,
              }),
              ...(token.authentication && {
                authentication_3DS: token.authentication,
              }),
            },
          },
        },
      );

      const attempt = {
        sessionId,
        authenticated: token.authentication !== null,
      };
      // From here on a charge may exist.
      try {
        const outcome = await complete(cartId, headers);
        if (outcome) return outcome;
        // Every refusal is a 400. A 200 without an order is a payment Medusa
        // could not record: the session cannot be trusted either.
        logPayment("payment_without_order", { cartId, sessionId });
        return { kind: "pending" };
      } catch (error) {
        const refused =
          error instanceof MedusaRequestError &&
          error.status < 500 &&
          // Another request is completing this cart right now.
          error.status !== 409;
        if (!refused) {
          logPayment("payment_without_answer", {
            cartId,
            failure: error instanceof Error ? error.message : "unknown error",
          });
          return afterNoAnswer(cartId, headers);
        }
        if (error.status === 429) return { kind: "too_many_attempts" };
        switch (error.code) {
          case "receipt_required":
            return { kind: "receipt_required" };
          case "quantity_limit":
          case "variant_unavailable":
          case "insufficient_inventory":
            return { kind: "stock_changed" };
          default:
            return afterRefusal(cartId, attempt, error.code);
        }
      }
    },
  };
}
