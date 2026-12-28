// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { addToCart } from "@/modules/cart/application/add-to-cart";
import { CartRejectedError } from "@/modules/cart/application/ports";
import { removeLine } from "@/modules/cart/application/remove-line";
import { updateLineQuantity } from "@/modules/cart/application/update-line-quantity";
import {
  aBackorderOffer,
  aCart,
  aLine,
  anOffer,
  fakeProducts,
} from "@/modules/cart/testing/cart-builders";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import {
  createMedusaCartRepository,
  createMedusaProductLookup,
} from "./cart.medusa";

const CART = "cart_01TEST";

type Variant = {
  id: string;
  sku: string;
  price: number | null;
  status: "in_stock" | "backorder" | "unavailable";
  lead?: { min: number; max: number };
  max: number;
};

const PRIME: Variant = {
  id: "variant_prime",
  sku: "ANK-A2688",
  price: 189.9,
  status: "in_stock",
  max: 5,
};
const NANO: Variant = {
  id: "variant_nano",
  sku: "ANK-A121D-WHT",
  price: 248.9,
  status: "backorder",
  lead: { min: 15, max: 20 },
  max: 2,
};

type Item = { id: string; variant: Variant; quantity: number; price?: number };

/** A small Medusa: one cart, its line items and two variants. */
function setup({
  items = [],
  variants = [PRIME, NANO],
  completed = false,
  reject,
}: {
  items?: Item[];
  variants?: Variant[];
  completed?: boolean;
  /** Refuses every change to the cart. */
  reject?: { status: number; code: string };
} = {}) {
  const lines = items.map((item) => ({ ...item }));
  const writes: string[] = [];
  let created = 0;

  const cart = () => ({
    id: CART,
    completed_at: completed ? "2026-12-27T10:00:00Z" : null,
    // Newest first: the adapter must not depend on Medusa's order.
    items: lines
      .map((line, index) => ({
        id: line.id,
        variant_id: line.variant.id,
        variant_sku: line.variant.sku,
        variant_title: "Blanco",
        product_title: `Producto ${line.variant.sku}`,
        product_handle: "producto",
        product_collection: "Anker",
        quantity: line.quantity,
        unit_price: line.price ?? line.variant.price,
        created_at: `2026-12-27T10:00:0${index}Z`,
      }))
      .reverse(),
  });

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const [, , resource, cartId, , lineId] = url.pathname.split("/");

    if (method === "GET") {
      switch (resource) {
        case "regions":
          return Response.json({
            regions: [{ id: "reg_pe", currency_code: "pen" }],
          });
        case "product-variants":
          return Response.json({
            variants: variants
              .filter(({ sku }) => sku === url.searchParams.get("sku"))
              .map(({ id, sku, price }) => ({
                id,
                sku,
                calculated_price: price && {
                  calculated_amount: price,
                  original_amount: price,
                },
              })),
          });
        case "variant-availability":
          return Response.json({
            variant_availability: variants
              .filter(({ id }) =>
                url.searchParams.getAll("variant_id[]").includes(id),
              )
              .map(({ id, status, lead, max }) => ({
                variant_id: id,
                status,
                lead_time_days: lead ?? null,
                max_quantity: max,
              })),
          });
        default:
          return cartId === CART
            ? Response.json({ cart: cart() })
            : Response.json({ type: "not_found" }, { status: 404 });
      }
    }

    if (reject) {
      return Response.json(
        { type: "not_allowed", code: reject.code },
        { status: reject.status },
      );
    }
    writes.push(
      `${method} ${url.pathname.replace("/store/carts", "")} ${JSON.stringify(body)}`,
    );
    if (method === "DELETE") {
      lines.splice(
        lines.findIndex(({ id }) => id === lineId),
        1,
      );
      return Response.json({ id: lineId, deleted: true });
    }
    if (lineId) {
      const line = lines.find(({ id }) => id === lineId);
      if (line) line.quantity = body.quantity;
    } else if (cartId) {
      const variant = variants.find(({ id }) => id === body.variant_id);
      created += 1;
      if (variant)
        lines.push({ id: `li_${created}`, variant, quantity: body.quantity });
    }
    return Response.json({ cart: cart() });
  });

  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    fetchMock,
  );
  const snapshots = fakeProducts([anOffer(), aBackorderOffer()]);
  return {
    carts: createMedusaCartRepository(client, snapshots),
    products: createMedusaProductLookup(client, snapshots),
    writes,
    lines,
  };
}

describe("createMedusaCartRepository", () => {
  describe("get", () => {
    it("maps the lines, oldest first, with their catalog snapshot", async () => {
      const { carts } = setup({
        items: [
          { id: "li_a", variant: PRIME, quantity: 2 },
          { id: "li_b", variant: NANO, quantity: 1 },
        ],
      });

      expect(await carts.get(CART)).toEqual(
        aCart(
          [aLine({ quantity: 2 }), aLine({ quantity: 1 }, aBackorderOffer())],
          CART,
        ),
      );
    });

    it("answers null for an unknown or completed cart", async () => {
      expect(await setup().carts.get("cart_other")).toBeNull();
      expect(await setup({ completed: true }).carts.get(CART)).toBeNull();
    });

    it("answers an empty cart", async () => {
      expect(await setup().carts.get(CART)).toEqual(aCart([], CART));
    });

    it("shows the unit price of the cart, the one Medusa charges", async () => {
      const { carts } = setup({
        items: [{ id: "li_a", variant: PRIME, quantity: 1, price: 150 }],
      });

      expect((await carts.get(CART))?.lines[0]?.unitPrice).toBe(15000);
    });

    it("keeps a line that sold out or has less stock than its units", async () => {
      const soldOut = { ...PRIME, status: "unavailable" as const, max: 0 };
      const scarce = { ...NANO, status: "in_stock" as const, max: 1 };
      const { carts } = setup({
        variants: [soldOut, scarce],
        items: [
          { id: "li_a", variant: soldOut, quantity: 2 },
          { id: "li_b", variant: scarce, quantity: 3 },
        ],
      });

      expect((await carts.get(CART))?.lines).toMatchObject([
        {
          quantity: 2,
          maxQuantity: 2,
          availability: { status: "unavailable" },
        },
        { quantity: 3, maxQuantity: 3, availability: { status: "in_stock" } },
      ]);
    });

    it("shows a product the catalog no longer has from the line itself", async () => {
      const gone = { ...PRIME, id: "variant_gone", sku: "GONE-1" };
      const { carts } = setup({
        items: [{ id: "li_a", variant: gone, quantity: 1 }],
      });

      expect((await carts.get(CART))?.lines[0]).toMatchObject({
        availability: { status: "unavailable" },
        product: {
          name: "Producto GONE-1",
          brand: "Anker",
          variantLabel: "Blanco",
          href: "/productos/producto?variante=gone-1",
          image: { src: "/mock/products/generico.svg" },
        },
      });
    });
  });

  it("creates a cart in the PEN region", async () => {
    const { carts, writes } = setup();

    expect(await carts.create()).toEqual(aCart([], CART));
    expect(writes).toEqual(['POST  {"region_id":"reg_pe"}']);
  });

  describe("save", () => {
    it("sends only what changed: removes, updates, then adds", async () => {
      const other = { ...PRIME, id: "variant_other", sku: "OTHER-1" };
      const { carts, writes } = setup({
        variants: [PRIME, NANO, other],
        items: [
          { id: "li_other", variant: other, quantity: 1 },
          { id: "li_prime", variant: PRIME, quantity: 1 },
        ],
      });

      await carts.save(
        aCart(
          [aLine({ quantity: 3 }), aLine({ quantity: 2 }, aBackorderOffer())],
          CART,
        ),
      );

      expect(writes).toEqual([
        `DELETE /${CART}/line-items/li_other null`,
        `POST /${CART}/line-items/li_prime {"quantity":3}`,
        `POST /${CART}/line-items {"variant_id":"variant_nano","quantity":2}`,
      ]);
    });

    it("has Medusa reprice a line whose price changed", async () => {
      const { carts, writes } = setup({
        items: [{ id: "li_a", variant: PRIME, quantity: 1, price: 150 }],
      });

      await carts.save(aCart([aLine()], CART));
      expect(writes).toEqual([`POST /${CART}/line-items/li_a {"quantity":1}`]);
    });

    it("sends nothing for an unchanged cart", async () => {
      const { carts, writes } = setup({
        items: [{ id: "li_a", variant: PRIME, quantity: 1 }],
      });

      await carts.save(aCart([aLine()], CART));
      expect(writes).toEqual([]);
    });

    it.each([
      ["insufficient_inventory", "quantity_limit"],
      ["quantity_limit", "quantity_limit"],
      ["variant_unavailable", "unavailable"],
    ])("turns Medusa's %s into a rejection", async (code, reason) => {
      const { carts } = setup({ reject: { status: 400, code } });

      const error = await carts
        .save(aCart([aLine()], CART))
        .catch((caught) => caught);
      expect(error).toBeInstanceOf(CartRejectedError);
      expect(error).toMatchObject({ reason });
    });

    it("lets any other failure through", async () => {
      const { carts } = setup({ reject: { status: 500, code: "api_error" } });

      await expect(
        carts.save(aCart([aLine()], CART)),
      ).rejects.not.toBeInstanceOf(CartRejectedError);
    });
  });
});

describe("createMedusaProductLookup", () => {
  it("answers the snapshot with today's price, availability and stock", async () => {
    const { products } = setup({
      variants: [{ ...PRIME, price: 179.9, max: 3 }],
    });

    expect(await products.findOffer("ANK-A2688")).toEqual(
      anOffer({ unitPrice: 17990, stockLimit: 3 }),
    );
  });

  it("answers a backorder with its lead time", async () => {
    expect(await setup().products.findOffer("ANK-A121D-WHT")).toMatchObject({
      availability: { status: "backorder", leadTimeDays: { min: 15, max: 20 } },
      stockLimit: 2,
    });
  });

  it("answers unavailable without a stock limit", async () => {
    const offer = await setup({
      variants: [{ ...PRIME, status: "unavailable", max: 0 }],
    }).products.findOffer("ANK-A2688");

    expect(offer?.availability).toEqual({ status: "unavailable" });
    expect(offer).not.toHaveProperty("stockLimit");
  });

  it("answers null for an unknown SKU or one without a price", async () => {
    expect(await setup().products.findOffer("NOPE-1")).toBeNull();
    expect(
      await setup({
        variants: [{ ...PRIME, price: null }],
      }).products.findOffer("ANK-A2688"),
    ).toBeNull();
  });
});

describe("the cart use cases over Medusa", () => {
  it("adds, clamps to the stock, changes and removes a line", async () => {
    const services = setup({ variants: [{ ...PRIME, max: 3 }] });

    const added = await addToCart(services, undefined, {
      sku: "ANK-A2688",
      quantity: 5,
    });
    expect(added).toMatchObject({
      ok: true,
      added: 3,
      clamped: { limit: { max: 3, reason: "stock_limit" } },
    });
    expect(services.lines).toMatchObject([{ quantity: 3 }]);

    await updateLineQuantity(services, CART, { sku: "ANK-A2688", quantity: 1 });
    expect(services.lines).toMatchObject([{ quantity: 1 }]);

    await removeLine(services.carts, CART, "ANK-A2688");
    expect(services.lines).toEqual([]);
  });
});
