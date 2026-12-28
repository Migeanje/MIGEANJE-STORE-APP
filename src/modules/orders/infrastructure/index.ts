// Composition root of the orders module. `server-only` turns an import from a
// Client Component into a build error: orders hold personal data and the
// payment gateway will hold Culqi's secret key (F4).
import "server-only";
import { randomBytes } from "node:crypto";
import { createOrderLookup } from "@/modules/orders/application/order-lookup";
import type {
  CheckoutPayments,
  OrderLookup,
  OrderRepository,
  PaymentGateway,
} from "@/modules/orders/application/ports";
import type { OrderStatus } from "@/modules/orders/domain/order";
import {
  type AttemptLimiter,
  createAttemptLimiter,
} from "@/shared/lib/attempt-limiter";
import { readDataSource } from "@/shared/lib/data-source";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { readMedusaConfig } from "@/shared/lib/medusa/config";
import { requestIdentityHeaders } from "@/shared/lib/medusa/request-identity";
import {
  DEMO_ORDER_EMAIL,
  DEMO_TRACKING_ORDERS,
  demoOrders,
} from "./fixtures/demo-orders";
import { createInMemoryOrderRepository } from "./in-memory-order-repository";
import {
  createInMemoryReconciliationLog,
  type InMemoryReconciliationLog,
} from "./in-memory-reconciliation-log";
import { createMockPaymentGateway } from "./mock-payment-gateway";
import { createMedusaOrderLookup } from "./order-lookup.medusa";
import { createMedusaCheckoutPayments } from "./payments.medusa";

// DEV ONLY: with DATA_SOURCE=mock, orders live in this process's memory (on
// globalThis, so dev hot reloads keep them). Lost on restart, not shared
// between server instances.
const MOCK_ORDERS = Symbol.for("migeanje-store.orders.mock-repository");
type MockOrdersGlobal = typeof globalThis & {
  [MOCK_ORDERS]?: OrderRepository;
};

/** Medusa stores the order while it charges: these ports have no adapter. */
function mockOnly(what: string): never {
  throw new Error(`The ${what} only exists with DATA_SOURCE=mock.`);
}

// Without the secret, development seals with a key that dies with the process.
const DEV_SECRET = randomBytes(32).toString("hex");

function orderAccessSecret(): string {
  const secret = process.env.STOREFRONT_SERVER_SECRET?.trim();
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("STOREFRONT_SERVER_SECRET is required in production.");
  }
  return secret || DEV_SECRET;
}

/** Reading one order as its buyer, from the source `DATA_SOURCE` selects. */
export function getOrderLookup(): OrderLookup {
  switch (readDataSource()) {
    case "mock":
      return createOrderLookup(getOrderRepository());
    case "medusa":
      return createMedusaOrderLookup({
        client: createMedusaClient(readMedusaConfig()),
        clientHeaders: requestIdentityHeaders,
        secret: orderAccessSecret(),
      });
  }
}

/**
 * Whole orders, for `placeOrder` and the mock lookups. The mock store starts
 * with the demo orders (dated relative to its creation); the repository
 * itself and `findOrder` know nothing about them.
 */
export function getOrderRepository(): OrderRepository {
  switch (readDataSource()) {
    case "mock": {
      const global = globalThis as MockOrdersGlobal;
      global[MOCK_ORDERS] ??= createInMemoryOrderRepository({
        store: new Map(
          demoOrders(new Date()).map((order) => [order.number, order]),
        ),
      });
      return global[MOCK_ORDERS];
    }
    case "medusa":
      return mockOnly("order repository");
  }
}

export type DemoTracking = {
  email: string;
  orders: readonly { number: string; status: OrderStatus }[];
};

/** The demo orders to hint on the tracking page; null unless DATA_SOURCE=mock. */
export function getDemoTracking(): DemoTracking | null {
  return readDataSource() === "mock"
    ? { email: DEMO_ORDER_EMAIL, orders: DEMO_TRACKING_ORDERS }
    : null;
}

// Failed order lookups allowed per client key and window.
const LOOKUP_MAX_FAILURES = 10;
const LOOKUP_WINDOW_MS = 15 * 60 * 1000;

const LOOKUP_ATTEMPTS = Symbol.for(
  "migeanje-store.orders.order-lookup-attempts",
);
type LookupAttemptsGlobal = typeof globalThis & {
  [LOOKUP_ATTEMPTS]?: AttemptLimiter;
};

/**
 * Failed order lookups by number and email per client key (10 per 15
 * minutes), shared by the public tracking and the confirmation unlock, for
 * every data source. Keys come from `identifyClient` (`shared/lib/client-key.ts`). In
 * this process's memory: a best-effort guard; real rate limiting belongs to
 * the edge or the backend.
 */
export function getOrderLookupAttempts(): AttemptLimiter {
  const global = globalThis as LookupAttemptsGlobal;
  global[LOOKUP_ATTEMPTS] ??= createAttemptLimiter({
    maxFailures: LOOKUP_MAX_FAILURES,
    windowMs: LOOKUP_WINDOW_MS,
  });
  return global[LOOKUP_ATTEMPTS];
}

// DEV ONLY, like the mock orders: approved charges whose order could not be
// stored, in this process's memory (lost on restart).
const MOCK_RECONCILIATIONS = Symbol.for(
  "migeanje-store.orders.mock-reconciliation-log",
);
type MockReconciliationsGlobal = typeof globalThis & {
  [MOCK_RECONCILIATIONS]?: InMemoryReconciliationLog;
};

/**
 * Approved charges whose order could not be stored, to reconcile by hand.
 * Real idempotency (Culqi idempotency key / order intent) arrives in F4.
 */
export function getReconciliationLog(): InMemoryReconciliationLog {
  switch (readDataSource()) {
    case "mock": {
      const global = globalThis as MockReconciliationsGlobal;
      global[MOCK_RECONCILIATIONS] ??= createInMemoryReconciliationLog();
      return global[MOCK_RECONCILIATIONS];
    }
    case "medusa":
      return mockOnly("reconciliation log");
  }
}

/** The simulated payment for mock data (Culqi in F4). */
export function getPaymentGateway(): PaymentGateway {
  switch (readDataSource()) {
    case "mock":
      return createMockPaymentGateway();
    case "medusa":
      return mockOnly("payment gateway");
  }
}

/** Paying a cart kept in Medusa. The mock pays through `placeOrder`. */
export function getCheckoutPayments(): CheckoutPayments {
  if (readDataSource() !== "medusa") {
    throw new Error("Paying with a card token needs DATA_SOURCE=medusa.");
  }
  return createMedusaCheckoutPayments({
    client: createMedusaClient(readMedusaConfig()),
    clientHeaders: requestIdentityHeaders,
  });
}
