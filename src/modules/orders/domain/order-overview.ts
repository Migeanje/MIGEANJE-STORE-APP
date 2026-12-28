import type { Order, OrderStatus } from "./order";

/*
 * What Medusa answers about an order. It has no delivery estimate, buyer,
 * address or comprobante (asked to the API, Engram #887), and it knows two
 * statuses that end an order early.
 */

export const ENDED_STATUSES = ["cancelado", "reembolsado"] as const;
export type EndedStatus = (typeof ENDED_STATUSES)[number];
export type OverviewStatus = OrderStatus | EndedStatus;

export type OrderOverview = {
  number: string;
  /** ISO date-time. */
  placedAt: string;
  status: OverviewStatus;
  /** In order; `at` is null when unknown or not reached yet. */
  timeline: readonly { status: OverviewStatus; at: string | null }[];
  /** Money given back (or on its way), oldest first. In céntimos. */
  refunds: readonly { amount: number; at: string }[];
  lines: readonly {
    id: string;
    name: string;
    /** Empty for a product without options. */
    variantLabel: string;
    quantity: number;
    /** In céntimos. */
    lineTotal: number;
  }[];
  /** In céntimos. */
  totals: { subtotal: number; shipping: number; total: number };
};

/** An order as its data source knows it. */
export type FoundOrder =
  | { detail: "full"; order: Order }
  | { detail: "overview"; order: OrderOverview };

export function hasEnded(status: OverviewStatus): status is EndedStatus {
  return (ENDED_STATUSES as readonly string[]).includes(status);
}
