import { findOrder, findOrderWithAccessToken } from "./find-order";
import type { OrderLookup, OrderRepository } from "./ports";

/** `OrderLookup` over a repository that keeps whole orders (the mock). */
export function createOrderLookup(orders: OrderRepository): OrderLookup {
  return {
    async identify(number, email) {
      const order = await findOrder(orders, number, email);
      return order && { number: order.number, accessToken: order.accessToken };
    },
    async open({ number, accessToken }) {
      const order = await findOrderWithAccessToken(orders, number, accessToken);
      return order && { detail: "full", order };
    },
  };
}
