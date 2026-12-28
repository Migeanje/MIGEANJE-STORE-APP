import { TAX_NOTE } from "@/modules/checkout/ui/checkout-copy";
import type {
  OrderOverview,
  OverviewStatus,
} from "@/modules/orders/domain/order-overview";
import { formatPEN } from "@/shared/lib/money";
import type { OrderSummaryProps } from "@/shared/ui/organisms/order-summary";
import type { OrderConfirmationProps } from "@/shared/ui/templates/order-confirmation";
import type { TrackedOrder } from "@/shared/ui/templates/order-tracking";
import {
  ENDED_ORDER_DESCRIPTIONS,
  ENDED_ORDER_LABELS,
  ORDER_STATUS_DESCRIPTIONS,
  ORDER_STATUS_LABELS,
  OVERVIEW_NEXT_STEPS,
} from "./order-copy";
import { orderTrackingHref } from "./order-paths";
import { orderPlacedOn, reachedAt } from "./order-tracking-view";

/*
 * The confirmation and the tracking of an order as Medusa answers it: only
 * what it says, nothing guessed and no email promised.
 */

const LABELS = { ...ORDER_STATUS_LABELS, ...ENDED_ORDER_LABELS };
const DESCRIPTIONS = {
  ...ORDER_STATUS_DESCRIPTIONS,
  ...ENDED_ORDER_DESCRIPTIONS,
};

function summary(
  order: OrderOverview,
): Pick<
  OrderSummaryProps,
  "lines" | "subtotal" | "shipping" | "total" | "notes"
> {
  return {
    lines: order.lines.map((line) => ({
      key: line.id,
      name: line.name,
      variantLabel: line.variantLabel || undefined,
      quantity: line.quantity,
      lineTotal: line.lineTotal,
    })),
    ...order.totals,
    notes: [TAX_NOTE],
  };
}

function steps(order: OrderOverview): TrackedOrder["steps"] {
  const current = order.timeline.findIndex(
    ({ status }) => status === order.status,
  );
  return order.timeline.map(({ status, at }, index) => ({
    id: status,
    label: LABELS[status],
    description: DESCRIPTIONS[status],
    state: index === current ? "current" : index < current ? "done" : "pending",
    ...(at && index <= current ? { reachedAt: reachedAt(at) } : {}),
  }));
}

function refundText({ amount, at }: OrderOverview["refunds"][number]): string {
  return `${formatPEN(amount)} · ${orderPlacedOn({ placedAt: at }).label}`;
}

export function overviewTrackingView(order: OrderOverview): TrackedOrder {
  return {
    number: order.number,
    status: LABELS[order.status],
    placedOn: orderPlacedOn(order),
    steps: steps(order),
    refunds:
      order.refunds.length > 0 ? order.refunds.map(refundText) : undefined,
    summary: summary(order),
  };
}

const JUST_PAID: readonly OverviewStatus[] = ["pagado", "en_importacion"];

export function overviewConfirmationView(
  order: OrderOverview,
): OrderConfirmationProps {
  return {
    orderNumber: order.number,
    nextSteps: JUST_PAID.includes(order.status)
      ? OVERVIEW_NEXT_STEPS
      : undefined,
    summary: summary(order),
    trackingHref: orderTrackingHref(order.number),
    continueHref: "/",
  };
}
