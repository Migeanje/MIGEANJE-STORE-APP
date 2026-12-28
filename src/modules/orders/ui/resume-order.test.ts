// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCartPaid, resumePlacedOrder } from "./resume-order";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  placedOrder: vi.fn(),
  isCompleted: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined,
    set: (name: string, value: string) => mocks.jar.set(name, value),
  }),
}));
vi.mock("@/modules/orders/infrastructure", () => ({
  getCheckoutPayments: () => ({
    placedOrder: mocks.placedOrder,
    isCompleted: mocks.isCompleted,
  }),
}));

const PLACED = { orderId: "order_1", number: "MG-2026-000042" };

beforeEach(() => {
  mocks.jar.clear();
  mocks.jar.set("mg_cart", "cart_01TEST");
  mocks.isCompleted.mockReset();
  mocks.placedOrder.mockReset().mockResolvedValue(PLACED);
  vi.stubEnv("DATA_SOURCE", "medusa");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a cart that was already paid", () => {
  it("opens its order: remembers it, forgets the cart and answers the confirmation", async () => {
    expect(await resumePlacedOrder()).toBe(
      "/checkout/confirmacion/MG-2026-000042",
    );
    expect(mocks.placedOrder).toHaveBeenCalledWith("cart_01TEST");
    expect(mocks.jar.get("mg_order")).toBe("MG-2026-000042.order_1");
    expect(mocks.jar.get("mg_cart")).toBe("");
  });

  it("changes nothing for a cart without an order", async () => {
    mocks.placedOrder.mockResolvedValue(null);
    expect(await resumePlacedOrder()).toBeNull();
    expect(mocks.jar.get("mg_cart")).toBe("cart_01TEST");
    expect(mocks.jar.has("mg_order")).toBe(false);
  });

  it("keeps the cart when its order cannot be read now, to try again", async () => {
    mocks.placedOrder.mockResolvedValue("unconfirmed");
    expect(await resumePlacedOrder()).toBe("/checkout/pedido-en-revision");
    expect(mocks.jar.get("mg_cart")).toBe("cart_01TEST");
    expect(mocks.jar.has("mg_order")).toBe(false);
  });

  it("tells whether the cart is paid", async () => {
    mocks.isCompleted.mockResolvedValue(true);
    expect(await isCartPaid()).toBe(true);
    expect(mocks.placedOrder).not.toHaveBeenCalled();
  });

  it("asks nothing without a cart or with mock data", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    expect(await isCartPaid()).toBe(false);
    expect(await resumePlacedOrder()).toBeNull();
    vi.stubEnv("DATA_SOURCE", "medusa");
    mocks.jar.clear();
    expect(await isCartPaid()).toBe(false);
    expect(mocks.isCompleted).not.toHaveBeenCalled();
    expect(mocks.placedOrder).not.toHaveBeenCalled();
  });
});
