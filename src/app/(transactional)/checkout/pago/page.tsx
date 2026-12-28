import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PaymentStepContainer } from "@/modules/checkout/ui/checkout-step.containers";
import { placeOrderAction } from "@/modules/orders/ui/actions";
import { PLACED_ORDER_PATH } from "@/modules/orders/ui/order-paths";
import { payWithTokenAction } from "@/modules/orders/ui/pay-with-token-action";
import { findPendingPayment } from "@/modules/orders/ui/pending-payment";
import { findPlacedOrder } from "@/modules/orders/ui/resume-order";

export const metadata: Metadata = {
  title: "Pago",
  robots: { index: false },
};

/**
 * Checkout step 3: the card payment. The orders module places the
 * order and says whether this cart's payment already awaits confirmation
 * (the checkout's `PayAction` and `PendingPaymentLookup` extension points).
 * A cart that is already an order opens it.
 */
export default async function CheckoutPaymentPage() {
  if (await findPlacedOrder()) redirect(PLACED_ORDER_PATH);
  return (
    <PaymentStepContainer
      pay={placeOrderAction}
      payWithToken={payWithTokenAction}
      pendingPayment={findPendingPayment}
    />
  );
}
