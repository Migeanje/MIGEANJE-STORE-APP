import type { Metadata } from "next";
import { PaymentPendingNotice } from "@/modules/checkout/ui/payment-pending-notice";
import { PLACED_ORDER_PATH } from "@/modules/orders/ui/order-paths";
import { Button } from "@/shared/ui/atoms/button";
import { Heading } from "@/shared/ui/atoms/heading";

export const metadata: Metadata = {
  title: "Pedido en revisión",
  robots: { index: false },
};

/** The cart was paid, but its order could not be read right now. */
export default function OrderUnderReviewPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-start gap-6 px-4 py-10 sm:px-8 lg:py-16">
      <Heading level={1} size="display-l" className="text-balance">
        Estamos revisando tu pedido
      </Heading>
      <PaymentPendingNotice headingLevel={2} />
      <Button asChild size="lg">
        {/* Not a Link: that route writes cookies, so it must not be prefetched. */}
        <a href={PLACED_ORDER_PATH}>Ver mi pedido</a>
      </Button>
    </div>
  );
}
