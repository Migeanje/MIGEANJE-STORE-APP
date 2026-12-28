// Server-only: it reads and writes the cart and order cookies.
import "server-only";
import {
  clearCartId,
  readCartId,
} from "@/modules/cart/infrastructure/cart-cookie";
import type { PlacedOrder } from "@/modules/orders/application/ports";
import { getCheckoutPayments } from "@/modules/orders/infrastructure";
import { writeOrderAccess } from "@/modules/orders/infrastructure/order-access-cookie";
import { readDataSource } from "@/shared/lib/data-source";
import { orderConfirmationPath } from "./order-paths";

/*
 * A payment can finish without its browser knowing: the page was reloaded,
 * the connection dropped or another tab paid. Its cart is then an order, and
 * the customer must see it instead of an empty cart.
 */

/** The order this browser's cart became, if any. */
export async function findPlacedOrder(): Promise<PlacedOrder | null> {
  if (readDataSource() !== "medusa") return null;
  const cartId = await readCartId();
  return cartId ? getCheckoutPayments().placedOrder(cartId) : null;
}

/**
 * Remembers that order and forgets the cart (only from a server action or a
 * route handler). The path of its confirmation, or null without an order.
 */
export async function resumePlacedOrder(): Promise<string | null> {
  const placed = await findPlacedOrder();
  if (!placed) return null;
  await writeOrderAccess({
    number: placed.number,
    accessToken: placed.orderId,
  });
  await clearCartId();
  return orderConfirmationPath(placed.number);
}
