import { TAX_NOTE } from "@/modules/checkout/ui/checkout-copy";
import type { OrderOverview } from "@/modules/orders/domain/order-overview";
import { formatPEN } from "@/shared/lib/money";
import type { OrderSummaryProps } from "@/shared/ui/organisms/order-summary";
import type { OrderConfirmationProps } from "@/shared/ui/templates/order-confirmation";
import type { TrackedOrder } from "@/shared/ui/templates/order-tracking";
import {
  ENDED_ORDER_DESCRIPTIONS,
  ENDED_ORDER_LABELS,
  ORDER_STATUS_DESCRIPTIONS,
  ORDER_STATUS_LABELS,
  OVERVIEW_BACKORDER_NOTE,
  OVERVIEW_IMPORT_NOTE,
  OVERVIEW_IMPORT_STEPS,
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
    importNote:
      order.status === "en_importacion" ? OVERVIEW_IMPORT_NOTE : undefined,
    refunds:
      order.refunds.length > 0 ? order.refunds.map(refundText) : undefined,
    summary: summary(order),
  };
}

/** Only for an order that has not started its way yet. */
function nextSteps({ status }: OrderOverview): string[] | undefined {
  if (status === "en_importacion") return OVERVIEW_IMPORT_STEPS;
  return status === "pagado" ? OVERVIEW_NEXT_STEPS : undefined;
}

export function overviewConfirmationView(
  order: OrderOverview,
): OrderConfirmationProps {
  return {
    orderNumber: order.number,
    backorderNote:
      order.status === "en_importacion" ? OVERVIEW_BACKORDER_NOTE : undefined,
    nextSteps: nextSteps(order),
    summary: summary(order),
    trackingHref: orderTrackingHref(order.number),
    continueHref: "/",
  };
}
