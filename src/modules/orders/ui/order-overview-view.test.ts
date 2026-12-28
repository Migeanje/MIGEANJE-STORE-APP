// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { OrderOverview } from "@/modules/orders/domain/order-overview";
import {
  overviewConfirmationView,
  overviewTrackingView,
} from "./order-overview-view";

const AT = "2026-12-28T17:00:00.000Z";

function anOverview(overrides: Partial<OrderOverview> = {}): OrderOverview {
  return {
    number: "MG-2026-000042",
    placedAt: AT,
    status: "pagado",
    timeline: [
      { status: "pagado", at: AT },
      { status: "preparando", at: null },
      { status: "en_camino", at: null },
      { status: "entregado", at: null },
    ],
    refunds: [],
    lines: [
      {
        id: "ordli_1",
        name: "Anker Prime Charger",
        variantLabel: "Negro",
        quantity: 2,
        lineTotal: 37980,
      },
    ],
    totals: { subtotal: 37980, shipping: 1000, total: 38980 },
    ...overrides,
  };
}
const states = (order: OrderOverview) =>
  overviewTrackingView(order).steps.map(({ id, state }) => `${id}:${state}`);

describe("overviewTrackingView", () => {
  it("marks the steps around the current status", () => {
    expect(states(anOverview())).toEqual([
      "pagado:current",
      "preparando:pending",
      "en_camino:pending",
      "entregado:pending",
    ]);
    expect(
      states(
        anOverview({
          status: "en_camino",
          timeline: [
            { status: "pagado", at: AT },
            // Shipped without a recorded preparation.
            { status: "preparando", at: null },
            { status: "en_camino", at: AT },
            { status: "entregado", at: null },
          ],
        }),
      ),
    ).toEqual([
      "pagado:done",
      "preparando:done",
      "en_camino:current",
      "entregado:pending",
    ]);
  });

  it("ends a canceled order at its cancellation, and lists what was given back", () => {
    const view = overviewTrackingView(
      anOverview({
        status: "cancelado",
        timeline: [
          { status: "pagado", at: AT },
          { status: "cancelado", at: AT },
        ],
        refunds: [{ amount: 38980, at: AT }],
      }),
    );
    expect(view.status).toBe("Cancelado");
    expect(view.steps.at(-1)).toMatchObject({
      label: "Cancelado",
      state: "current",
    });
    expect(view.refunds).toEqual(["S/\u00A0389.80 · 28 de diciembre de 2026"]);
  });

  it("shows only what the backend answers: no delivery, address or receipt", () => {
    const view = overviewTrackingView(anOverview());
    expect(view.delivery).toBeUndefined();
    expect(view.shippingAddress).toBeUndefined();
    expect(view.receipt).toBeUndefined();
    expect(view.refunds).toBeUndefined();
    expect(view.summary).toMatchObject({
      subtotal: 37980,
      shipping: 1000,
      total: 38980,
      lines: [{ key: "ordli_1", variantLabel: "Negro", lineTotal: 37980 }],
    });
  });
});

describe("overviewConfirmationView", () => {
  it("promises no email: the backend sends none yet", () => {
    const view = overviewConfirmationView(anOverview());
    expect(view.email).toBeUndefined();
    expect(JSON.stringify(view)).not.toMatch(/correo/i);
    expect(view.trackingHref).toBe(
      "/pedidos/seguimiento?numero=MG-2026-000042",
    );
    expect(view.nextSteps?.length).toBeGreaterThan(1);
  });

  it("has no next steps once the order is under way", () => {
    expect(
      overviewConfirmationView(anOverview({ status: "entregado" })).nextSteps,
    ).toBeUndefined();
  });
});
