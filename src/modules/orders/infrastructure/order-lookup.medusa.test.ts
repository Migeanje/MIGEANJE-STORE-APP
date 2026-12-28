// @vitest-environment node

import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { createMedusaOrderLookup } from "./order-lookup.medusa";

const VIEW = {
  id: "order_01TEST",
  number: "MG-2026-000042",
  created_at: "2026-12-28T17:00:00.000Z",
  currency_code: "pen",
  status: "en_camino",
  timeline: [
    { status: "pagado", at: "2026-12-28T17:00:00.000Z" },
    { status: "preparando", at: "2026-12-29T17:00:00.000Z" },
    { status: "en_camino", at: "2026-12-30T17:00:00.000Z" },
    { status: "entregado", at: null },
  ],
  refunds: [
    { amount: 39.9, currency_code: "pen", at: "2026-12-30T18:00:00.000Z" },
  ],
  items: [
    {
      id: "ordli_1",
      title: "Anker Prime Charger",
      product_title: "Anker Prime Charger",
      variant_title: "100W / Negro",
      quantity: 2,
      unit_price: 189.9,
      thumbnail: null,
    },
  ],
  // Medusa's subtotal includes the shipping.
  totals: {
    total: 389.8,
    subtotal: 389.8,
    tax_total: 0,
    shipping_total: 10,
    discount_total: 0,
  },
};
const OVERVIEW = {
  number: "MG-2026-000042",
  placedAt: "2026-12-28T17:00:00.000Z",
  status: "en_camino",
  timeline: VIEW.timeline,
  refunds: [{ amount: 3990, at: "2026-12-30T18:00:00.000Z" }],
  lines: [
    {
      id: "ordli_1",
      name: "Anker Prime Charger",
      variantLabel: "100W · Negro",
      quantity: 2,
      lineTotal: 37980,
    },
  ],
  totals: { subtotal: 37980, shipping: 1000, total: 38980 },
};
const EMAIL = "ana@correo.pe";

function setup(answer: () => Response = () => Response.json({ order: VIEW })) {
  const calls: { route: string; headers: Headers; body: unknown }[] = [];
  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        route: `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`,
        headers: new Headers(init?.headers),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return answer();
    }),
  );
  return {
    calls,
    lookup: createMedusaOrderLookup({
      client,
      clientHeaders: async () => ({ "x-forwarded-for": "190.12.3.4" }),
      secret: "test-secret",
    }),
  };
}
const refuse = (status: number) => () =>
  Response.json({ code: null, type: "x", message: "internal" }, { status });

describe("identify", () => {
  it("asks with the number and the email, and its access opens the order again", async () => {
    const { lookup, calls } = setup();

    const access = await lookup.identify("mg 2026 000042", " ANA@correo.pe ");
    expect(calls[0]).toMatchObject({
      route: "POST /store/order-tracking",
      body: { number: "MG-2026-000042", email: EMAIL },
    });
    expect(calls[0]?.headers.get("x-forwarded-for")).toBe("190.12.3.4");

    if (!access || typeof access === "string") throw new Error("No access");
    expect(access.number).toBe("MG-2026-000042");
    // The cookie splits its value at the dot, and never shows the email.
    expect(access.accessToken).not.toMatch(/[.@]/);
    expect(await lookup.open(access)).toEqual({
      detail: "overview",
      order: OVERVIEW,
    });
    expect(calls[1]).toMatchObject({
      route: "POST /store/order-tracking",
      body: { number: "MG-2026-000042", email: EMAIL },
    });
  });

  it("asks nothing for a malformed number", async () => {
    const { lookup, calls } = setup();
    expect(await lookup.identify("123", EMAIL)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it.each([
    [404, null],
    [429, "too_many_attempts"],
  ])("maps a %d", async (status, result) => {
    const { lookup } = setup(refuse(status));
    expect(await lookup.identify(VIEW.number, EMAIL)).toBe(result);
  });

  it("throws when the backend fails: it is not a wrong email", async () => {
    await expect(
      setup(refuse(500)).lookup.identify(VIEW.number, EMAIL),
    ).rejects.toThrow("500");
  });
});

describe("open", () => {
  it("reads the order just paid with the access cookie the API expects", async () => {
    const { lookup, calls } = setup();

    expect(
      await lookup.open({ number: VIEW.number, accessToken: VIEW.id }),
    ).toEqual({ detail: "overview", order: OVERVIEW });
    expect(calls[0]?.route).toBe("GET /store/order-confirmations/order_01TEST");
    expect(calls[0]?.headers.get("cookie")).toBe(
      "mg_order=MG-2026-000042.order_01TEST",
    );
  });

  it("never tries an email this server did not check: guesses would skip the limit", async () => {
    const { lookup, calls } = setup();
    const access = await lookup.identify(VIEW.number, EMAIL);
    if (!access || typeof access === "string") throw new Error("No access");
    const [, seal] = access.accessToken.split("~");
    const guess = Buffer.from("otra@correo.pe").toString("base64url");
    const forged = createHmac("sha256", "guessed-secret")
      .update(guess)
      .digest("base64url");

    for (const attempt of [
      { ...access, accessToken: `email_${guess}` },
      { ...access, accessToken: `email_${guess}~${seal}` },
      { ...access, accessToken: `email_${guess}~${forged}` },
      // The right email, sealed for another order.
      { ...access, number: "MG-2026-000043" },
    ]) {
      expect(await lookup.open(attempt)).toBeNull();
    }
    expect(calls).toHaveLength(1);
  });

  it.each([404, 429])("is null after a %d", async (status) => {
    const { lookup } = setup(refuse(status));
    expect(
      await lookup.open({ number: VIEW.number, accessToken: VIEW.id }),
    ).toBeNull();
  });

  it.each([
    "order_01/../../carts",
    "order_",
    "email_%%%",
    `email_${Buffer.from("not an email").toString("base64url")}`,
    "0b9f4f7e-3c1a-4d2b-9e8f-7a6b5c4d3e2f",
  ])("asks nothing with the token %s", async (accessToken) => {
    const { lookup, calls } = setup();
    expect(await lookup.open({ number: VIEW.number, accessToken })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it.each(["Anker Prime Charger", "Default variant", null])(
    "has no variant label for a product without options (%s)",
    async (variant_title) => {
      const { lookup } = setup(() =>
        Response.json({
          order: { ...VIEW, items: [{ ...VIEW.items[0], variant_title }] },
        }),
      );
      expect(
        await lookup.open({ number: VIEW.number, accessToken: VIEW.id }),
      ).toMatchObject({ order: { lines: [{ variantLabel: "" }] } });
    },
  );

  it("never opens another order than the one of the access", async () => {
    const { lookup } = setup(() =>
      Response.json({ order: { ...VIEW, number: "MG-2026-000043" } }),
    );
    expect(
      await lookup.open({ number: VIEW.number, accessToken: VIEW.id }),
    ).toBeNull();
  });
});
