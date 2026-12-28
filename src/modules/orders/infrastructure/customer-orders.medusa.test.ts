// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { readMedusaCustomerOrders } from "./customer-orders.medusa";

function row(n: number, status = "pagado") {
  return {
    number: `MG-2026-${String(n).padStart(6, "0")}`,
    created_at: "2026-12-27T15:00:00.000Z",
    status,
    total: 199.9,
    currency_code: "pen",
    item_count: 2,
  };
}

function setup(rows: ReturnType<typeof row>[]) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const { searchParams } = new URL(String(input));
    const offset = Number(searchParams.get("offset"));
    const limit = Number(searchParams.get("limit"));
    return Response.json({
      orders: rows.slice(offset, offset + limit),
      count: rows.length,
    });
  });
  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    fetchMock,
  );
  return { client, fetchMock };
}

describe("readMedusaCustomerOrders", () => {
  it("maps the summaries, with the customer's session", async () => {
    const { client, fetchMock } = setup([row(1, "cancelado")]);

    expect(await readMedusaCustomerOrders(client, "token")).toEqual([
      {
        number: "MG-2026-000001",
        placedAt: "2026-12-27T15:00:00.000Z",
        status: "cancelado",
        total: 19990,
        itemCount: 2,
      },
    ]);
    expect(
      new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("cookie"),
    ).toBe("connect.sid=token");
  });

  it("reads every page, and none for a customer without orders", async () => {
    const many = setup(Array.from({ length: 70 }, (_, n) => row(n)));
    expect(await readMedusaCustomerOrders(many.client, "t")).toHaveLength(70);
    expect(many.fetchMock).toHaveBeenCalledTimes(2);

    expect(await readMedusaCustomerOrders(setup([]).client, "t")).toEqual([]);
  });
});
