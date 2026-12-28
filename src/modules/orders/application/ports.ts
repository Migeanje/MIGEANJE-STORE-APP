import type { CardToken } from "@/modules/checkout/domain/card-token";
import type { PaymentCard } from "@/modules/checkout/domain/payment-card";
import type { Order, UnpaidOrder } from "@/modules/orders/domain/order";
import type { FoundOrder } from "@/modules/orders/domain/order-overview";

/**
 * Port: where orders are kept (in memory for `DATA_SOURCE=mock`, Medusa
 * orders in F3).
 */
export interface OrderRepository {
  /**
   * Reserves a fresh order number for an order placed at `placedAt`: no
   * stored order has it and no other call gets it, so the order can be built
   * and checked with its final number before the card is charged.
   */
  reserveNumber(placedAt: Date): Promise<string>;
  /** Stores the order; the same order (same access token) may be saved again. */
  save(order: Order): Promise<void>;
  /** The order with this exact number, or null. */
  findByNumber(number: string): Promise<Order | null>;
  /**
   * The orders whose buyer used this exact (normalized) email, in any order
   * (the account's "Mis pedidos").
   */
  findByEmail(email: string): Promise<Order[]>;
}

/** What lets a browser open one order: its number plus a secret. */
export type OrderAccess = { number: string; accessToken: string };

/** Port: reading one order as its buyer, without an account. */
export interface OrderLookup {
  /**
   * The access of the order with this number whose buyer used this email
   * (both as typed). Null for an unknown number and a wrong email alike.
   */
  identify(
    number: string,
    email: string,
  ): Promise<OrderAccess | null | "too_many_attempts">;
  /** The order of an access, or null when it is wrong or no longer valid. */
  open(access: OrderAccess): Promise<FoundOrder | null>;
}

/** What to charge, in céntimos. The card is never stored by anyone. */
export type ChargeRequest = {
  amount: number;
  currency: "PEN";
  /** Receipt email for the payment provider. */
  email: string;
  description: string;
  /**
   * The simulated payment takes the test card itself. With Culqi (F4) the
   * card is tokenized in the browser and this becomes the Culqi token.
   */
  card: PaymentCard;
};

export type DeclineReason = "card_declined" | "not_a_test_card";

export type ChargeResult =
  | { status: "approved"; chargeId: string }
  | { status: "declined"; reason: DeclineReason };

/** Port: charges a card (the demo gateway now, Culqi in F4). */
export interface PaymentGateway {
  charge(request: ChargeRequest): Promise<ChargeResult>;
}

/**
 * An approved charge whose order could not be stored: someone must reconcile
 * it by hand (store the order or refund the charge) and contact the customer.
 * Never card data.
 */
export type PendingReconciliation = {
  /** The order as checked before the charge, with its reserved number. */
  order: UnpaidOrder;
  chargeId: string;
  /** What was charged, in céntimos. */
  amount: number;
  currency: "PEN";
  cartId: string;
  /** Why the order could not be stored (an error message). */
  failure: string;
  /** ISO date-time. */
  recordedAt: string;
};

/**
 * Port: approved charges whose order could not be stored (in memory for
 * `DATA_SOURCE=mock`). It only keeps a record: real idempotency (a Culqi
 * idempotency key or an order intent created before the charge) belongs to F4.
 */
export interface ReconciliationLog {
  record(entry: PendingReconciliation): Promise<void>;
  /**
   * The latest pending reconciliation of this cart, or null: its payment was
   * charged, so the cart must not be charged again.
   */
  findByCart(cartId: string): Promise<PendingReconciliation | null>;
}

/** What the customer is told about a payment that was not made. */
export type PaymentDecline =
  | "declined"
  | "check_card"
  | "try_again"
  | "authentication_failed";

export type PlacedOrder = { orderId: string; number: string };

export type PaymentOutcome =
  | ({ kind: "placed" } & PlacedOrder)
  /** Nothing was charged. */
  | { kind: "declined"; reason: PaymentDecline }
  /** Nothing was charged yet: the bank wants to verify this same token. */
  | { kind: "authenticate" }
  /** Nobody can say yet whether it was charged. Never "try again". */
  | { kind: "pending" }
  /** Refused before charging. */
  | { kind: "too_many_attempts" }
  | { kind: "receipt_required" }
  | { kind: "stock_changed" }
  | { kind: "refused" };

export type PaymentRequest = {
  cartId: string;
  email: string;
  /** What the customer saw, in céntimos: anything else is never charged. */
  total: number;
  token: CardToken;
};

/**
 * Port: paying a cart kept in the backend, which charges and creates the
 * order in one step (Medusa). The mock pays through `placeOrder` instead.
 */
export interface CheckoutPayments {
  /** Whether this cart may already be charged without an order. */
  isPending(cartId: string): Promise<boolean>;
  /** Whether this cart was paid and is an order now. */
  isCompleted(cartId: string): Promise<boolean>;
  /**
   * The order this cart became, or null while it is still a cart.
   * "unconfirmed" when it is an order that cannot be read right now.
   */
  placedOrder(cartId: string): Promise<PlacedOrder | "unconfirmed" | null>;
  /** Throws only before anything could be charged. */
  pay(request: PaymentRequest): Promise<PaymentOutcome>;
}
