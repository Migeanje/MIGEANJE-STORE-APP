// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_ORDER_EMAIL } from "@/modules/orders/infrastructure/fixtures/demo-orders";
import { anOrder } from "@/modules/orders/testing/order-builders";
import { customerOrderSummary, findCustomerOrders } from "./customer-orders";

vi.mock("server-only", () => ({}));

const session = vi.hoisted(() => ({ token: null as string | null }));
vi.mock("@/modules/account/infrastructure/session-cookie", () => ({
  readSessionToken: async () => session.token,
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("customerOrderSummary", () => {
  it("summarizes an order for the account's order list", () => {
    expect(customerOrderSummary(anOrder())).toEqual({
      number: "MG-2026-000123",
      placedOn: { label: "2 de octubre de 2026", dateTime: "2026-10-02" },
      status: "Pagado",
      total: anOrder().totals.total,
      itemCountLabel: "2 productos",
      trackingHref: "/pedidos/seguimiento?numero=MG-2026-000123",
      detailHref: "/checkout/confirmacion/MG-2026-000123",
    });
  });
});

describe("findCustomerOrders", () => {
  it("lists the demo orders of the demo email, newest first", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");

    const orders = await findCustomerOrders(DEMO_ORDER_EMAIL.toUpperCase());

    // The order on its way was placed after the one still importing.
    expect(orders.map(({ status }) => status)).toEqual([
      "En camino",
      "En importación",
      "Entregado",
    ]);
    const dates = orders.map(({ placedOn }) => placedOn.dateTime);
    expect(dates).toEqual(dates.toSorted().reverse());
  });

  it("finds nothing for an email without orders", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");

    expect(await findCustomerOrders("nadie@correo.pe")).toEqual([]);
  });
});

describe("findCustomerOrders with Medusa", () => {
  it("lists the orders of the session, whatever email it gets", async () => {
    vi.stubEnv("DATA_SOURCE", "medusa");
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://medusa.test");
    vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        Response.json({
          count: 1,
          orders: [
            {
              number: "MG-2026-000007",
              created_at: "2026-12-28T03:00:00.000Z",
              status: "reembolsado",
              total: 199.9,
              item_count: 1,
            },
          ],
        }),
      );

    session.token = null;
    expect(await findCustomerOrders("otro@correo.pe")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    session.token = "token";
    expect(await findCustomerOrders("otro@correo.pe")).toEqual([
      {
        number: "MG-2026-000007",
        // 22:00 of the day before in Lima.
        placedOn: { label: "27 de diciembre de 2026", dateTime: "2026-12-27" },
        status: "Reembolsado",
        total: 19990,
        itemCountLabel: "1 producto",
        trackingHref: "/pedidos/seguimiento?numero=MG-2026-000007",
        detailHref: "/checkout/confirmacion/MG-2026-000007",
      },
    ]);
    fetchMock.mockRestore();
  });
});
