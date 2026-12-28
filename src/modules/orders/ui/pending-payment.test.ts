// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import * as infrastructure from "@/modules/orders/infrastructure";
import { anOrder } from "@/modules/orders/testing/order-builders";
import { findPendingPayment } from "./pending-payment";

const { getReconciliationLog } = infrastructure;

vi.mock("server-only", () => ({}));
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  jar.clear();
});

describe("findPendingPayment", () => {
  it("with Medusa, trusts the session and this browser's last answer", async () => {
    vi.stubEnv("DATA_SOURCE", "medusa");
    const isPending = vi.fn(async () => false);
    vi.spyOn(infrastructure, "getCheckoutPayments").mockReturnValue({
      isPending,
      isCompleted: vi.fn(),
      placedOrder: vi.fn(),
      pay: vi.fn(),
    });
    expect(await findPendingPayment("cart_01TEST")).toBeNull();

    jar.set("mg_pending_payment", "cart_01TEST");
    expect(await findPendingPayment("cart_01TEST")).toEqual({});
    expect(await findPendingPayment("cart_01OTHER")).toBeNull();

    isPending.mockResolvedValue(true);
    expect(await findPendingPayment("cart_01OTHER")).toEqual({});
  });

  it("tells the payment step that a cart already has a charge to reconcile", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    const cartId = crypto.randomUUID();
    expect(await findPendingPayment(cartId)).toBeNull();

    const { payment: _payment, ...order } = anOrder({
      number: "MG-2026-777001",
    });
    await getReconciliationLog().record({
      order,
      chargeId: "chr_demo_9",
      amount: order.totals.total,
      currency: "PEN",
      cartId,
      failure: "disk full",
      recordedAt: "2026-10-02T15:00:00.000Z",
    });

    // Only the reference: never the order's personal data.
    expect(await findPendingPayment(cartId)).toEqual({
      reference: "MG-2026-777001",
    });
    expect(await findPendingPayment(crypto.randomUUID())).toBeNull();
  });
});
