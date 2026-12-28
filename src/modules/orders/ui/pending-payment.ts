// The checkout's `PendingPaymentLookup`, for the /checkout/pago route.
// Server-only: it reads the reconciliation log.
import "server-only";
import type { PendingPaymentLookup } from "@/modules/checkout/ui/pay-action";
import {
  getCheckoutPayments,
  getReconciliationLog,
} from "@/modules/orders/infrastructure";
import { readDataSource } from "@/shared/lib/data-source";

/**
 * Whether this cart has a payment that was charged but whose order could not
 * be stored (pending reconciliation). Only the reference (the reserved order
 * number) leaves the orders module, never the order's personal data.
 */
export const findPendingPayment: PendingPaymentLookup = async (cartId) => {
  if (readDataSource() === "medusa") {
    // No reference: such a charge has no order yet.
    return (await getCheckoutPayments().isPending(cartId)) ? {} : null;
  }
  const pending = await getReconciliationLog().findByCart(cartId);
  return pending ? { reference: pending.order.number } : null;
};
