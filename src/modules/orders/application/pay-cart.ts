import type {
  CartRepository,
  ProductLookup,
} from "@/modules/cart/application/ports";
import type { Cart } from "@/modules/cart/domain/cart";
import type { CardToken } from "@/modules/checkout/domain/card-token";
import {
  type CheckoutDraft,
  hasUsableReceipt,
} from "@/modules/checkout/domain/checkout-draft";
import {
  type PaymentQuote,
  paymentQuote,
  samePaymentQuote,
} from "@/modules/checkout/domain/payment-quote";
import type { ShippingRates } from "@/modules/checkout/domain/shipping";
import { type CartChange, repriceCart } from "./place-order";
import type { CheckoutPayments, PaymentOutcome } from "./ports";

export type PayCartServices = {
  payments: Pick<CheckoutPayments, "isPending" | "pay">;
  carts: CartRepository;
  products: ProductLookup;
};

export type PayCartInput = {
  cart: Cart | null;
  draft: CheckoutDraft | null;
  token: CardToken;
  /** What the payment page showed; only compared, never charged. */
  expected: PaymentQuote | null;
  rates: ShippingRates;
  facturaEnabled: boolean;
};

export type PayCartResult =
  | PaymentOutcome
  | { kind: "empty_cart" }
  | { kind: "incomplete_checkout"; step: "contact" | "receipt" }
  | { kind: "cart_changed"; changes: CartChange[] };

/**
 * Pays a cart kept in the backend with a card token, under the same rules as
 * `placeOrder`: a cart that may already be charged is never paid again, every
 * line is checked against today's offer first, and only the total the
 * customer saw can be charged. Throws only before a charge.
 */
export async function payCart(
  { payments, carts, products }: PayCartServices,
  { cart, draft, token, expected, rates, facturaEnabled }: PayCartInput,
): Promise<PayCartResult> {
  if (!cart || cart.lines.length === 0) return { kind: "empty_cart" };
  if (await payments.isPending(cart.id)) return { kind: "pending" };
  if (!draft?.contact || draft.cartId !== cart.id) {
    return { kind: "incomplete_checkout", step: "contact" };
  }
  if (!hasUsableReceipt(draft, { facturaEnabled })) {
    return { kind: "incomplete_checkout", step: "receipt" };
  }

  const repriced = await repriceCart(cart, products);
  if (repriced.changes.length > 0) {
    await carts.save(repriced.cart);
    return { kind: "cart_changed", changes: repriced.changes };
  }

  const { customer, address } = draft.contact;
  const quote = paymentQuote(
    cart.lines,
    {
      departamento: address.ubigeo.departamento.code,
      provincia: address.ubigeo.provincia.code,
    },
    rates,
  );
  if (!quote) throw new Error("A complete checkout always has a total");
  if (!expected || !samePaymentQuote(expected, quote)) {
    return {
      kind: "cart_changed",
      changes: [
        { kind: "quote", from: expected?.total ?? null, to: quote.total },
      ],
    };
  }
  return payments.pay({
    cartId: cart.id,
    email: customer.email,
    total: quote.total,
    token,
  });
}
