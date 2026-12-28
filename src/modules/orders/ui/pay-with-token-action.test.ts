// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  INITIAL_TOKEN_PAYMENT,
  tokenPaymentData,
} from "@/modules/checkout/ui/token-payment";
import type { PayCartResult } from "@/modules/orders/application/pay-cart";
import { payWithTokenAction } from "./pay-with-token-action";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  payCart: vi.fn(),
  resumePlacedOrder: vi.fn(),
  refresh: vi.fn(),
  jar: new Map<string, string>(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));
vi.mock("next/cache", () => ({ refresh: () => mocks.refresh() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined,
    set: (name: string, value: string) => mocks.jar.set(name, value),
  }),
}));
vi.mock("@/modules/orders/application/pay-cart", () => ({
  payCart: mocks.payCart,
}));
vi.mock("./resume-order", () => ({
  resumePlacedOrder: mocks.resumePlacedOrder,
}));
vi.mock("@/modules/orders/infrastructure", () => ({
  getCheckoutPayments: () => ({}),
}));

const TOKEN = "tkn_test_approv0000000000";
const post = () =>
  payWithTokenAction(
    INITIAL_TOKEN_PAYMENT,
    tokenPaymentData(
      { tokenId: TOKEN, deviceId: null },
      { total: 19990, fingerprint: "1a2b3c4d" },
    ),
  );
const answer = (result: PayCartResult) =>
  mocks.payCart.mockResolvedValueOnce(result);

beforeEach(() => {
  mocks.jar.clear();
  mocks.payCart.mockReset();
  mocks.resumePlacedOrder.mockReset().mockResolvedValue(null);
  mocks.refresh.mockReset();
});

describe("payWithTokenAction", () => {
  it("remembers the order, forgets the cart and goes to the confirmation", async () => {
    mocks.jar.set("mg_cart", "cart_01TEST");
    answer({ kind: "placed", orderId: "order_1", number: "MG-2026-000042" });

    await expect(post()).rejects.toThrow(
      "NEXT_REDIRECT:/checkout/confirmacion/MG-2026-000042",
    );
    // The API's confirmation route reads exactly this value.
    expect(mocks.jar.get("mg_order")).toBe("MG-2026-000042.order_1");
    expect(mocks.jar.get("mg_cart")).toBe("");
  });

  it("asks the browser to verify the same token with the bank", async () => {
    answer({ kind: "authenticate" });

    expect(await post()).toEqual({
      formError: null,
      authenticate: { tokenId: TOKEN, deviceId: null },
      pending: false,
    });
  });

  it("offers no way to pay again while the payment is uncertain", async () => {
    answer({ kind: "pending" });

    expect(await post()).toEqual({
      formError: null,
      authenticate: null,
      pending: true,
    });
  });

  it("remembers an uncertain payment, so a reload cannot pay again", async () => {
    mocks.jar.set("mg_cart", "cart_01TEST");
    answer({ kind: "pending" });
    await post();
    expect(mocks.jar.get("mg_pending_payment")).toBe("cart_01TEST");

    expect(await post()).toMatchObject({ pending: true });
    expect(mocks.payCart).toHaveBeenCalledTimes(1);
  });

  it("lets another cart pay", async () => {
    mocks.jar.set("mg_cart", "cart_01OTHER");
    mocks.jar.set("mg_pending_payment", "cart_01TEST");
    answer({ kind: "refused" });

    expect(await post()).toMatchObject({ pending: false });
    expect(mocks.payCart).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ kind: "empty_cart" }, "/carrito"],
    [{ kind: "incomplete_checkout", step: "contact" }, "/checkout/contacto"],
    [{ kind: "receipt_required" }, "/checkout/comprobante"],
  ] as const)("sends %j back to its step", async (result, path) => {
    answer(result);

    await expect(post()).rejects.toThrow(`NEXT_REDIRECT:${path}`);
  });

  it.each([
    [{ kind: "declined", reason: "declined" }, "Prueba con otra tarjeta"],
    [{ kind: "declined", reason: "check_card" }, "Revisa los datos"],
    [{ kind: "declined", reason: "authentication_failed" }, "verificar"],
    [{ kind: "refused" }, "Algo salió mal"],
    [{ kind: "too_many_attempts" }, "en una hora"],
    [{ kind: "stock_changed" }, "ya no está disponible"],
  ] as const)("explains %j", async (result, text) => {
    answer(result);

    expect((await post()).formError?.message).toContain(text);
  });

  it("opens the order when the cart was already paid from another tab", async () => {
    mocks.resumePlacedOrder.mockResolvedValue("/checkout/confirmacion/MG-1");
    answer({ kind: "empty_cart" });

    await expect(post()).rejects.toThrow(
      "NEXT_REDIRECT:/checkout/confirmacion/MG-1",
    );
  });

  it("shows the notice when it cannot tell what became of the cart", async () => {
    mocks.resumePlacedOrder.mockRejectedValue(new Error("down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    answer({ kind: "empty_cart" });

    expect(await post()).toMatchObject({ pending: true, formError: null });
    log.mockRestore();
  });

  it("re-renders the page when the cart changed", async () => {
    answer({
      kind: "cart_changed",
      changes: [{ kind: "quote", from: 1, to: 19990 }],
    });

    expect(JSON.stringify((await post()).formError)).toContain(
      "S/\u00A0199.90",
    );
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("refuses a malformed token without paying", async () => {
    expect(
      (await payWithTokenAction(INITIAL_TOKEN_PAYMENT, new FormData()))
        .formError,
    ).not.toBeNull();
    expect(mocks.payCart).not.toHaveBeenCalled();
  });

  it("answers a failure before the charge without logging the token", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.payCart.mockRejectedValueOnce(new Error("down"));

    expect((await post()).formError?.message).toContain(
      "No se hizo ningún cargo",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("tkn_");
    log.mockRestore();
  });
});
