import { notFound, redirect } from "next/navigation";
import { ORDER_NUMBER_PATTERN } from "@/modules/orders/domain/order";
import { hasEnded } from "@/modules/orders/domain/order-overview";
import { getOrderLookup } from "@/modules/orders/infrastructure";
import { readOrderAccess } from "@/modules/orders/infrastructure/order-access-cookie";
import { OrderConfirmation } from "@/shared/ui/templates/order-confirmation";
import { unlockOrderAction } from "./actions";
import { OrderAccessForm } from "./order-access-form";
import { overviewConfirmationView } from "./order-overview-view";
import { orderTrackingHref } from "./order-paths";
import { orderConfirmationView } from "./order-view";

/**
 * /checkout/confirmacion/[number]: the confirmation for the browser that
 * just paid (its access cookie holds the order's secret token); anyone else
 * opens it with the buyer's email. A malformed number is a 404.
 */
export async function OrderConfirmationContainer({
  number,
}: {
  number: string;
}) {
  if (!ORDER_NUMBER_PATTERN.test(number)) notFound();

  const access = await readOrderAccess();
  const found =
    access?.number === number ? await getOrderLookup().open(access) : null;
  if (!found) {
    return <OrderAccessForm number={number} action={unlockOrderAction} />;
  }
  if (found.detail === "full") {
    return <OrderConfirmation {...orderConfirmationView(found.order)} />;
  }
  // Nothing to thank for: its status says what happened.
  if (hasEnded(found.order.status)) redirect(orderTrackingHref(number));
  return <OrderConfirmation {...overviewConfirmationView(found.order)} />;
}
