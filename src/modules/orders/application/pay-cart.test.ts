// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { CartOffer } from "@/modules/cart/domain/cart";
import {
  aCart,
  aLine,
  anOffer,
  CART_ID,
  fakeCarts,
  fakeProducts,
} from "@/modules/cart/testing/cart-builders";
import { paymentQuote } from "@/modules/checkout/domain/payment-quote";
import { SHIPPING_RATES } from "@/modules/checkout/domain/shipping";
import { aContact, BOLETA } from "@/modules/checkout/testing/checkout-builders";
import { type PayCartInput, payCart } from "./pay-cart";
import type { CheckoutPayments } from "./ports";

const LIMA = { departamento: "15", provincia: "1501" };
const RATES = {
  ...SHIPPING_RATES,
  lima_metro: { cost: 1500, transitDays: { min: 1, max: 2 } },
};
const cart = aCart([aLine({ quantity: 2 })]);
const TOKEN = {
  tokenId: "tkn_test_approv0000000000",
  deviceId: null,
  authentication: null,
};
const INPUT: PayCartInput = {
  cart,
  draft: { cartId: CART_ID, contact: aContact(), receipt: BOLETA },
  token: TOKEN,
  expected: paymentQuote(cart.lines, LIMA, RATES),
  rates: RATES,
  facturaEnabled: false,
};

function setup({
  offers = [anOffer()],
  pending = false,
}: {
  offers?: CartOffer[];
  pending?: boolean;
} = {}) {
  const pay = vi.fn<CheckoutPayments["pay"]>(async () => ({
    kind: "placed",
    orderId: "order_1",
    number: "MG-2026-000001",
  }));
  const { repository, store } = fakeCarts([cart]);
  return {
    pay,
    store,
    services: {
      payments: { pay, isPending: async () => pending },
      carts: repository,
      products: fakeProducts(offers),
    },
  };
}

describe("payCart", () => {
  it("pays exactly the total the customer saw, with the store's rates", async () => {
    const { services, pay } = setup();

    expect(await payCart(services, INPUT)).toMatchObject({ kind: "placed" });
    expect(pay).toHaveBeenCalledWith({
      cartId: CART_ID,
      email: aContact().customer.email,
      total: 2 * 18990 + 1500,
      token: TOKEN,
    });
  });

  it("never pays a cart that may already be charged", async () => {
    const { services, pay } = setup({ pending: true });

    expect(await payCart(services, INPUT)).toEqual({ kind: "pending" });
    expect(pay).not.toHaveBeenCalled();
  });

  it.each([
    ["no cart", { cart: null }, { kind: "empty_cart" }],
    ["an empty cart", { cart: aCart([]) }, { kind: "empty_cart" }],
    [
      "no draft",
      { draft: null },
      { kind: "incomplete_checkout", step: "contact" },
    ],
    [
      "no receipt",
      { draft: { cartId: CART_ID, contact: aContact(), receipt: null } },
      { kind: "incomplete_checkout", step: "receipt" },
    ],
  ])("does not pay with %s", async (_, change, result) => {
    const { services, pay } = setup();

    expect(await payCart(services, { ...INPUT, ...change })).toEqual(result);
    expect(pay).not.toHaveBeenCalled();
  });

  it.each([
    ["the price changed", [anOffer({ unitPrice: 17990 })], "price"],
    ["there is less stock", [anOffer({ stockLimit: 1 })], "quantity"],
    [
      "it sold out",
      [anOffer({ availability: { status: "unavailable" } })],
      "unavailable",
    ],
  ])("saves the cart and does not pay when %s", async (_, offers, kind) => {
    const { services, pay, store } = setup({ offers });

    expect(await payCart(services, INPUT)).toMatchObject({
      kind: "cart_changed",
      changes: [{ kind }],
    });
    expect(store.get(CART_ID)).not.toEqual(cart);
    expect(pay).not.toHaveBeenCalled();
  });

  it.each([
    ["another total", { total: 1, fingerprint: "00000000" }, 1],
    ["no quote at all", null, null],
  ])("does not pay when the page showed %s", async (_, expected, from) => {
    const { services, pay } = setup();

    expect(await payCart(services, { ...INPUT, expected })).toEqual({
      kind: "cart_changed",
      changes: [{ kind: "quote", from, to: 39480 }],
    });
    expect(pay).not.toHaveBeenCalled();
  });
});
