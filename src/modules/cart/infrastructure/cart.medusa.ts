import * as z from "zod";
import {
  CartRejectedError,
  type CartRejectionReason,
  type CartRepository,
  type ProductLookup,
} from "@/modules/cart/application/ports";
import type { CartLine, CartLineProduct } from "@/modules/cart/domain/cart";
import { productHref } from "@/modules/catalog/ui/catalog-url";
import {
  type MedusaClient,
  MedusaRequestError,
} from "@/shared/lib/medusa/client";
import { penRegionId } from "@/shared/lib/medusa/region";
import {
  readVariantAvailability,
  type VariantAvailability,
} from "@/shared/lib/medusa/variant-availability";
import { fromMajorUnits } from "@/shared/lib/money";

/*
 * The cart over Medusa's store carts (contract map of the API, "Cart"). The
 * cart id is the credential: it stays in the httpOnly cookie and on the
 * server. Nothing here is cached except the catalog snapshots (name, image).
 */

const itemSchema = z.object({
  id: z.string(),
  variant_id: z.string(),
  variant_sku: z.string(),
  variant_title: z.string().nullable(),
  product_title: z.string(),
  product_handle: z.string(),
  product_collection: z.string().nullable(),
  quantity: z.number(),
  /** In major units. */
  unit_price: z.number(),
  created_at: z.string(),
});
type MedusaItem = z.infer<typeof itemSchema>;

const cartSchema = z.object({
  cart: z.object({
    id: z.string(),
    completed_at: z.string().nullable(),
    items: z.array(itemSchema),
  }),
});
const CART_FIELDS = [
  "id",
  "completed_at",
  ...Object.keys(itemSchema.shape).map((field) => `items.${field}`),
].join(",");

const changedSchema = z.object({ cart: z.object({ id: z.string() }) });
const deletedSchema = z.object({ deleted: z.literal(true) });

const variantsSchema = z.object({
  variants: z.array(
    z.object({
      id: z.string(),
      sku: z.string(),
      calculated_price: z
        .object({ calculated_amount: z.number().nullable() })
        .nullish(),
    }),
  ),
});

/** The open cart's items, oldest first; null when unknown or completed. */
async function readItems(
  client: MedusaClient,
  cartId: string,
): Promise<MedusaItem[] | null> {
  try {
    const { cart } = await client.get(`/store/carts/${cartId}`, {
      schema: cartSchema,
      query: { fields: CART_FIELDS },
    });
    if (cart.completed_at !== null) return null;
    return cart.items.sort(
      (a, b) =>
        Date.parse(a.created_at) - Date.parse(b.created_at) ||
        a.id.localeCompare(b.id),
    );
  } catch (error) {
    if (error instanceof MedusaRequestError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

/** The published variant with this SKU and its price today. */
async function findVariant(client: MedusaClient, sku: string) {
  const { variants } = await client.get("/store/product-variants", {
    schema: variantsSchema,
    query: {
      sku,
      region_id: await penRegionId(client),
      fields: "id,sku,*calculated_price",
    },
  });
  return variants.find((variant) => variant.sku === sku) ?? null;
}

/** For a product the catalog no longer shows: what the line itself knows. */
function snapshotOf(item: MedusaItem): CartLineProduct {
  const title = item.variant_title ?? "";
  return {
    name: item.product_title,
    brand: item.product_collection || "Sin marca",
    variantLabel:
      title === item.product_title ? "" : title.replaceAll(" / ", " · "),
    href: productHref(item.product_handle, item.variant_sku),
    image: { src: "/mock/products/generico.svg", width: 640, height: 640 },
  };
}

/**
 * The line as it is now. When there is less stock than the line has units (or
 * none), it keeps its units: the cart shows it, the next change clamps it and
 * the payment step checks everything again.
 */
function toLine(
  item: MedusaItem,
  product: CartLineProduct,
  now: VariantAvailability | undefined,
): CartLine {
  return {
    sku: item.variant_sku,
    quantity: item.quantity,
    maxQuantity: Math.max(item.quantity, now?.maxQuantity ?? 0),
    unitPrice: fromMajorUnits(item.unit_price),
    availability: now?.availability ?? { status: "unavailable" },
    product,
  };
}

const REJECTIONS: Record<string, CartRejectionReason> = {
  insufficient_inventory: "quantity_limit",
  quantity_limit: "quantity_limit",
  variant_unavailable: "unavailable",
};

/** Medusa's refusals of a quantity as the port's error; the rest as it is. */
function asRejection(error: unknown): unknown {
  const reason =
    error instanceof MedusaRequestError && error.code !== null
      ? REJECTIONS[error.code]
      : undefined;
  return reason ? new CartRejectedError(reason, { cause: error }) : error;
}

/**
 * `DATA_SOURCE=medusa`: carts in Medusa. `snapshots` is the catalog's lookup,
 * for the name, label and image of each line. Medusa keeps one line per
 * variant because no metadata is ever sent.
 */
export function createMedusaCartRepository(
  client: MedusaClient,
  snapshots: ProductLookup,
): CartRepository {
  return {
    async get(id) {
      const items = await readItems(client, id);
      if (!items) return null;
      const [availability, offers] = await Promise.all([
        readVariantAvailability(
          client,
          items.map(({ variant_id }) => variant_id),
        ),
        Promise.all(
          items.map(({ variant_sku }) => snapshots.findOffer(variant_sku)),
        ),
      ]);
      const byVariant = new Map(
        availability.map((entry) => [entry.variantId, entry]),
      );
      return {
        id,
        lines: items.map((item, index) =>
          toLine(
            item,
            offers[index]?.product ?? snapshotOf(item),
            byVariant.get(item.variant_id),
          ),
        ),
      };
    },

    async create() {
      const { cart } = await client.post("/store/carts", {
        schema: changedSchema,
        body: { region_id: await penRegionId(client) },
      });
      return { id: cart.id, lines: [] };
    },

    /** Sends the differences: Medusa has no "replace the cart". */
    async save(cart) {
      const items = await readItems(client, cart.id);
      if (!items) throw new Error("The cart to save is gone or completed.");
      const path = `/store/carts/${cart.id}/line-items`;
      const wanted = new Map(cart.lines.map((line) => [line.sku, line]));
      const current = new Set(items.map(({ variant_sku }) => variant_sku));

      // One at a time: Medusa locks the cart for each change.
      try {
        for (const item of items) {
          if (wanted.has(item.variant_sku)) continue;
          await client.delete(`${path}/${item.id}`, { schema: deletedSchema });
        }
        for (const item of items) {
          const line = wanted.get(item.variant_sku);
          if (!line) continue;
          const { quantity, unitPrice } = line;
          // Setting the units again makes Medusa read the price again.
          const repriced = fromMajorUnits(item.unit_price) !== unitPrice;
          if (quantity === item.quantity && !repriced) continue;
          await client.post(`${path}/${item.id}`, {
            schema: changedSchema,
            body: { quantity },
          });
        }
        for (const { sku, quantity } of cart.lines) {
          if (current.has(sku)) continue;
          const variant = await findVariant(client, sku);
          if (!variant) throw new CartRejectedError("unavailable");
          await client.post(path, {
            schema: changedSchema,
            body: { variant_id: variant.id, quantity },
          });
        }
      } catch (error) {
        throw asRejection(error);
      }
    },
  };
}

/**
 * `DATA_SOURCE=medusa`: the catalog's snapshot of a SKU with its price and
 * availability read now, never from the catalog cache.
 */
export function createMedusaProductLookup(
  client: MedusaClient,
  snapshots: ProductLookup,
): ProductLookup {
  return {
    async findOffer(sku) {
      const [snapshot, variant] = await Promise.all([
        snapshots.findOffer(sku),
        findVariant(client, sku),
      ]);
      const amount = variant?.calculated_price?.calculated_amount ?? null;
      if (!snapshot || !variant || amount === null) return null;

      const [now] = await readVariantAvailability(client, [variant.id]);
      const availability = now?.availability ?? { status: "unavailable" };
      return {
        sku,
        unitPrice: fromMajorUnits(amount),
        availability,
        ...(now &&
          availability.status !== "unavailable" && {
            stockLimit: now.maxQuantity,
          }),
        product: snapshot.product,
      };
    },
  };
}
