// Server-only: it reads and writes the cart and order cookies.
import "server-only";
import {
  clearCartId,
  readCartId,
} from "@/modules/cart/infrastructure/cart-cookie";
import { getCheckoutPayments } from "@/modules/orders/infrastructure";
import { writeOrderAccess } from "@/modules/orders/infrastructure/order-access-cookie";
import { readDataSource } from "@/shared/lib/data-source";
import { ORDER_UNDER_REVIEW_PATH, orderConfirmationPath } from "./order-paths";

/*
 * A payment can finish without its browser knowing: the page was reloaded,
 * the connection dropped or another tab paid. Its cart is then an order, and
 * the customer must see it instead of an empty cart.
 */

async function medusaCartId(): Promise<string | undefined> {
  return readDataSource() === "medusa" ? readCartId() : undefined;
}

/** Whether this browser's cart is already an order. */
export async function isCartPaid(): Promise<boolean> {
  const cartId = await medusaCartId();
  return cartId !== undefined && getCheckoutPayments().isCompleted(cartId);
}

/**
 * Remembers that order and forgets the cart (only from a server action or a
 * route handler). The path to go to, or null when the cart is no order. An
 * order that cannot be read now keeps the cart cookie, to try again later.
 */
export async function resumePlacedOrder(): Promise<string | null> {
  const cartId = await medusaCartId();
  if (!cartId) return null;
  const placed = await getCheckoutPayments().placedOrder(cartId);
  if (!placed) return null;
  if (placed === "unconfirmed") return ORDER_UNDER_REVIEW_PATH;
  await writeOrderAccess({
    number: placed.number,
    accessToken: placed.orderId,
  });
  await clearCartId();
  return orderConfirmationPath(placed.number);
}
