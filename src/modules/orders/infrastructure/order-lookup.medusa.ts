import { createHmac, timingSafeEqual } from "node:crypto";
import * as z from "zod";
import { normalizeEmail } from "@/modules/checkout/domain/customer";
import type { OrderLookup } from "@/modules/orders/application/ports";
import {
  normalizeOrderNumber,
  ORDER_NUMBER_PATTERN,
  ORDER_STATUSES,
} from "@/modules/orders/domain/order";
import {
  ENDED_STATUSES,
  type OrderOverview,
} from "@/modules/orders/domain/order-overview";
import {
  type MedusaClient,
  MedusaRequestError,
} from "@/shared/lib/medusa/client";
import { fromMajorUnits } from "@/shared/lib/money";

/*
 * Orders for whoever proves they are the buyer (contract map of the API,
 * "Orders"). The access token has two forms:
 * - `order_…`, Medusa's id, right after paying: the API takes it for one hour;
 * - `email_<base64url>~<seal>` after a lookup with number and email. The API
 *   gives nothing to remember it by, so each visit asks again with the email.
 *   It stays in this browser's httpOnly cookie. The seal (an HMAC) proves
 *   that this server checked the pair: without it, a made-up cookie would
 *   try emails without counting as failed lookups.
 */
const PAID_TOKEN = /^order_\w+$/;
const EMAIL_TOKEN = /^email_([\w-]+)~([\w-]{43})$/;

const statusSchema = z.enum([...ORDER_STATUSES, ...ENDED_STATUSES]);
const answerSchema = z.object({
  order: z.object({
    number: z.string(),
    created_at: z.string(),
    status: statusSchema,
    timeline: z
      .array(z.object({ status: statusSchema, at: z.string().nullable() }))
      .min(1),
    // Every amount is in major units.
    refunds: z.array(z.object({ amount: z.number(), at: z.string() })),
    items: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        product_title: z.string().nullable(),
        variant_title: z.string().nullable(),
        quantity: z.int(),
        unit_price: z.number(),
      }),
    ),
    totals: z.object({ total: z.number(), shipping_total: z.number() }),
  }),
});

/** The only variant of a product has a generic title or the product's own. */
function variantLabel(variant: string | null, product: string): string {
  if (
    !variant ||
    variant === product ||
    /^default( variant)?$/i.test(variant)
  ) {
    return "";
  }
  return variant.split(" / ").join(" · ");
}

function toOverview({ order }: z.infer<typeof answerSchema>): OrderOverview {
  const lines = order.items.map((item) => {
    const name = item.product_title ?? item.title;
    return {
      id: item.id,
      name,
      variantLabel: variantLabel(item.variant_title, name),
      quantity: item.quantity,
      lineTotal: fromMajorUnits(item.unit_price) * item.quantity,
    };
  });
  return {
    number: order.number,
    placedAt: new Date(order.created_at).toISOString(),
    status: order.status,
    timeline: order.timeline,
    refunds: order.refunds.map(({ amount, at }) => ({
      amount: fromMajorUnits(amount),
      at,
    })),
    lines,
    totals: {
      // Medusa's own subtotal includes the shipping.
      subtotal: lines.reduce((sum, line) => sum + line.lineTotal, 0),
      shipping: fromMajorUnits(order.totals.shipping_total),
      total: fromMajorUnits(order.totals.total),
    },
  };
}

function sealOf(secret: string, number: string, encodedEmail: string) {
  return createHmac("sha256", secret)
    .update(`mg_order:${number}:${encodedEmail}`)
    .digest("base64url");
}

function emailToken(secret: string, number: string, email: string): string {
  const encoded = Buffer.from(email, "utf8").toString("base64url");
  return `email_${encoded}~${sealOf(secret, number, encoded)}`;
}

/** The email of a token this server sealed for this order, or null. */
function emailOf(
  secret: string,
  number: string,
  accessToken: string,
): string | null {
  const [, encoded, seal] = EMAIL_TOKEN.exec(accessToken) ?? [];
  if (!encoded || !seal) return null;
  const expected = sealOf(secret, number, encoded);
  // Both have 43 characters, as timingSafeEqual needs.
  return timingSafeEqual(Buffer.from(seal), Buffer.from(expected))
    ? Buffer.from(encoded, "base64url").toString("utf8")
    : null;
}

export type MedusaOrderLookupDeps = {
  client: MedusaClient;
  /** Who is asking, for Medusa's per-IP limit of failed lookups. */
  clientHeaders: () => Promise<Record<string, string>>;
  /** Seals the access of a lookup by email. */
  secret: string;
};

export function createMedusaOrderLookup({
  client,
  clientHeaders,
  secret,
}: MedusaOrderLookupDeps): OrderLookup {
  /** Posted, so the email reaches no URL. */
  async function track(number: string, email: string) {
    return toOverview(
      await client.post("/store/order-tracking", {
        schema: answerSchema,
        body: { number, email },
        headers: await clientHeaders(),
      }),
    );
  }

  async function paid(number: string, orderId: string) {
    return toOverview(
      await client.get(`/store/order-confirmations/${orderId}`, {
        schema: answerSchema,
        headers: { cookie: `mg_order=${number}.${orderId}` },
      }),
    );
  }

  return {
    async identify(typedNumber, typedEmail) {
      const number = normalizeOrderNumber(typedNumber);
      const email = normalizeEmail(typedEmail);
      if (!ORDER_NUMBER_PATTERN.test(number)) return null;
      try {
        await track(number, email);
      } catch (error) {
        if (error instanceof MedusaRequestError) {
          if (error.status === 404) return null;
          if (error.status === 429) return "too_many_attempts";
        }
        throw error;
      }
      return { number, accessToken: emailToken(secret, number, email) };
    },

    async open({ number, accessToken }) {
      if (!ORDER_NUMBER_PATTERN.test(number)) return null;
      const email = emailOf(secret, number, accessToken);
      if (!email && !PAID_TOKEN.test(accessToken)) return null;
      try {
        const order = email
          ? await track(number, email)
          : await paid(number, accessToken);
        return order.number === number ? { detail: "overview", order } : null;
      } catch (error) {
        // Expired, unknown or paused: the page asks for the email again.
        if (
          error instanceof MedusaRequestError &&
          (error.status === 404 || error.status === 429)
        ) {
          return null;
        }
        throw error;
      }
    },
  };
}
