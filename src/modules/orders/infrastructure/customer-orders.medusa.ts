import * as z from "zod";
import { ORDER_STATUSES } from "@/modules/orders/domain/order";
import type { MedusaClient } from "@/shared/lib/medusa/client";
import { sessionHeaders } from "@/shared/lib/medusa/session";
import { fromMajorUnits } from "@/shared/lib/money";

const PAGE_SIZE = 50;

const ordersSchema = z.object({
  count: z.number(),
  orders: z.array(
    z.object({
      number: z.string(),
      created_at: z.string(),
      // The API's projection also has the two that end an order early.
      status: z.enum([...ORDER_STATUSES, "cancelado", "reembolsado"]),
      /** In major units. */
      total: z.number(),
      item_count: z.number(),
    }),
  ),
});

export type MedusaOrderSummary = {
  number: string;
  /** ISO date-time. */
  placedAt: string;
  status: z.infer<typeof ordersSchema>["orders"][number]["status"];
  /** In céntimos. */
  total: number;
  itemCount: number;
};

/**
 * Every order of the session's customer, guest orders with the verified
 * email included, newest first (`GET /store/customers/me/orders`).
 */
export async function readMedusaCustomerOrders(
  client: MedusaClient,
  sessionToken: string,
): Promise<MedusaOrderSummary[]> {
  const found: MedusaOrderSummary[] = [];
  for (;;) {
    const { orders, count } = await client.get("/store/customers/me/orders", {
      schema: ordersSchema,
      query: { limit: PAGE_SIZE, offset: found.length },
      headers: sessionHeaders(sessionToken),
    });
    found.push(
      ...orders.map((order) => ({
        number: order.number,
        placedAt: new Date(order.created_at).toISOString(),
        status: order.status,
        total: fromMajorUnits(order.total),
        itemCount: order.item_count,
      })),
    );
    if (orders.length === 0 || found.length >= count) return found;
  }
}
