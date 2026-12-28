import { redirect } from "next/navigation";
import { CART_PATH } from "@/modules/cart/ui/cart-paths";
import { resumePlacedOrder } from "@/modules/orders/ui/resume-order";

/**
 * Opens the order of a cart that was already paid. A route handler because a
 * page cannot write cookies while it renders.
 */
export async function GET() {
  redirect((await resumePlacedOrder()) ?? CART_PATH);
}
