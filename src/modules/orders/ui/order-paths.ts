/** The confirmation page of an order (right after paying). */
export function orderConfirmationPath(number: string): string {
  return `/checkout/confirmacion/${encodeURIComponent(number)}`;
}

/** Opens the order that this browser's cart became (it writes cookies). */
export const PLACED_ORDER_PATH = "/checkout/pedido";

/** A paid cart whose order cannot be read right now. */
export const ORDER_UNDER_REVIEW_PATH = "/checkout/pedido-en-revision";

/** Public order status (M7): order number + email. */
export const ORDER_TRACKING_PATH = "/pedidos/seguimiento";

/** Tracking with the number already filled in. */
export function orderTrackingHref(number: string): string {
  return `${ORDER_TRACKING_PATH}?numero=${encodeURIComponent(number)}`;
}
