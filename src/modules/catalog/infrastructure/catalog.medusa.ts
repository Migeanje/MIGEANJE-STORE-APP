import * as z from "zod";
import type { CatalogRepository } from "@/modules/catalog/application/catalog-repository";
import type { Availability } from "@/modules/catalog/domain/availability";
import { type Catalog, parseCatalog } from "@/modules/catalog/domain/catalog";
import {
  type Category,
  categorySchema,
  SPEC_KINDS,
  specValueSchema,
} from "@/modules/catalog/domain/category";
import type { Product } from "@/modules/catalog/domain/product";
import type { MedusaClient } from "@/shared/lib/medusa/client";
import { createInMemoryCatalogRepository } from "./in-memory-catalog-repository";
import {
  type MedusaProduct,
  medusaCollectionSchema,
  medusaProductSchema,
  type ProductDetailsById,
  toBrand,
  toProduct,
} from "./medusa/product-mapper";

/** How long Next.js keeps each catalog answer: prices and stock may lag this. */
const REVALIDATE_SECONDS = 60;
const PAGE_SIZE = 100;
/** The batch routes accept 200 ids; fewer keep the URL short. */
const BATCH_SIZE = 100;

const countSchema = z.object({ count: z.number() });

const regionsSchema = z.object({
  regions: z.array(z.object({ id: z.string(), currency_code: z.string() })),
});
const categoriesSchema = countSchema.extend({
  product_categories: z.array(
    z.object({ id: z.string(), handle: z.string(), name: z.string() }),
  ),
});
const collectionsSchema = countSchema.extend({
  collections: z.array(medusaCollectionSchema),
});
const productsSchema = countSchema.extend({
  products: z.array(medusaProductSchema),
});
const specSchemasSchema = z.object({
  spec_schemas: z.array(
    z.object({
      category_id: z.string(),
      definitions: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          unit: z.string().nullable(),
          kind: z.enum(SPEC_KINDS),
          filterable: z.boolean(),
          comparable: z.boolean(),
          rank: z.number(),
        }),
      ),
    }),
  ),
});
const productSpecsSchema = z.object({
  product_specs: z.array(
    z.object({
      product_id: z.string(),
      specs: z.array(z.object({ key: z.string(), value: specValueSchema })),
    }),
  ),
});
const expertReviewsSchema = z.object({
  expert_reviews: z.array(
    z.object({
      product_id: z.string(),
      verdict: z.string(),
      for_whom: z.array(z.string()),
      not_for: z.array(z.string()),
      scores: z.array(
        z.object({
          criterion: z.string(),
          score: z.number(),
          note: z.string(),
        }),
      ),
    }),
  ),
});
const leadTimeSchema = z.object({ min: z.number(), max: z.number() });
const variantAvailabilitySchema = z.object({
  variant_availability: z.array(
    z.intersection(
      z.object({ variant_id: z.string() }),
      z.discriminatedUnion("status", [
        z.object({ status: z.literal("in_stock") }),
        z.object({
          status: z.literal("backorder"),
          lead_time_days: leadTimeSchema,
        }),
        z.object({ status: z.literal("unavailable") }),
      ]),
    ),
  ),
});

type AvailabilityRow = z.infer<
  typeof variantAvailabilitySchema
>["variant_availability"][number];

function toAvailability(row: AvailabilityRow): Availability {
  return row.status === "backorder"
    ? { status: "backorder", leadTimeDays: row.lead_time_days }
    : { status: row.status };
}

/** One bad record in the admin must not close the store: skip it and log it. */
function reportSkipped(error: unknown): void {
  console.error(
    `Skipped in the catalog: ${error instanceof Error ? error.message : error}`,
  );
}

function catalogReader(client: MedusaClient) {
  const get: MedusaClient["get"] = (path, options) =>
    client.get(path, { ...options, revalidateSeconds: REVALIDATE_SECONDS });

  /** Every row of a paginated list. */
  async function all<Row>(
    read: (page: { limit: number; offset: number }) => Promise<{
      rows: Row[];
      count: number;
    }>,
  ): Promise<Row[]> {
    const rows: Row[] = [];
    for (;;) {
      const page = await read({ limit: PAGE_SIZE, offset: rows.length });
      rows.push(...page.rows);
      if (page.rows.length === 0 || rows.length >= page.count) return rows;
    }
  }

  /** The rows of a batch route for every id; no request without ids. */
  async function batched<Row>(
    ids: readonly string[],
    read: (batch: string[]) => Promise<Row[]>,
  ): Promise<Row[]> {
    const batches: string[][] = [];
    for (let start = 0; start < ids.length; start += BATCH_SIZE) {
      batches.push(ids.slice(start, start + BATCH_SIZE));
    }
    return (await Promise.all(batches.map(read))).flat();
  }

  async function penRegionId(): Promise<string> {
    const { regions } = await get("/store/regions", {
      schema: regionsSchema,
      query: { limit: PAGE_SIZE },
    });
    const region = regions.find(({ currency_code }) => currency_code === "pen");
    if (!region) throw new Error("Medusa has no region with currency pen.");
    return region.id;
  }

  async function categories(): Promise<Category[]> {
    const rows = await all(async (page) => {
      const answer = await get("/store/product-categories", {
        schema: categoriesSchema,
        query: { ...page, order: "rank" },
      });
      return { rows: answer.product_categories, count: answer.count };
    });
    const schemas = await batched(
      rows.map(({ id }) => id),
      async (category_id) =>
        (
          await get("/store/spec-schemas", {
            schema: specSchemasSchema,
            query: { category_id },
          })
        ).spec_schemas,
    );
    const byCategory = new Map(
      schemas.map(({ category_id, definitions }) => [category_id, definitions]),
    );
    return rows.flatMap(({ id, handle, name }) => {
      const result = categorySchema.safeParse({
        slug: handle,
        name,
        specSchema: (byCategory.get(id) ?? []).map(
          ({ rank, unit, ...definition }) => ({
            ...definition,
            order: rank,
            ...(unit !== null && { unit }),
          }),
        ),
      });
      if (result.success) return [result.data];
      reportSkipped(
        `Medusa category "${handle}":\n${z.prettifyError(result.error)}`,
      );
      return [];
    });
  }

  async function brands() {
    const rows = await all(async (page) => {
      const answer = await get("/store/collections", {
        schema: collectionsSchema,
        query: { ...page, order: "created_at" },
      });
      return { rows: answer.collections, count: answer.count };
    });
    return rows.map(toBrand);
  }

  async function products(): Promise<MedusaProduct[]> {
    const region_id = await penRegionId();
    return all(async (page) => {
      const answer = await get("/store/products", {
        schema: productsSchema,
        query: {
          ...page,
          region_id,
          // "featured" is creation order (contract map, "Catalog").
          order: "created_at",
          fields: "*variants.calculated_price,*categories",
        },
      });
      return { rows: answer.products, count: answer.count };
    });
  }

  async function details(
    rows: readonly MedusaProduct[],
  ): Promise<ProductDetailsById> {
    const productIds = rows.map(({ id }) => id);
    const variantIds = rows.flatMap(({ variants }) =>
      variants.map(({ id }) => id),
    );
    const [specs, reviews, availability] = await Promise.all([
      batched(
        productIds,
        async (product_id) =>
          (
            await get("/store/product-specs", {
              schema: productSpecsSchema,
              query: { product_id },
            })
          ).product_specs,
      ),
      batched(
        productIds,
        async (product_id) =>
          (
            await get("/store/expert-reviews", {
              schema: expertReviewsSchema,
              query: { product_id },
            })
          ).expert_reviews,
      ),
      batched(
        variantIds,
        async (variant_id) =>
          (
            await get("/store/variant-availability", {
              schema: variantAvailabilitySchema,
              query: { variant_id },
            })
          ).variant_availability,
      ),
    ]);
    return {
      specs: new Map(
        specs.map((row) => [
          row.product_id,
          Object.fromEntries(row.specs.map(({ key, value }) => [key, value])),
        ]),
      ),
      reviews: new Map(
        reviews.map((row) => [
          row.product_id,
          {
            verdict: row.verdict,
            forWhom: row.for_whom,
            notFor: row.not_for,
            rubric: row.scores,
          },
        ]),
      ),
      availability: new Map(
        availability.map((row) => [row.variant_id, toAvailability(row)]),
      ),
    };
  }

  return { categories, brands, products, details };
}

async function loadCatalog(client: MedusaClient): Promise<Catalog> {
  const read = catalogReader(client);
  const [categories, brands, rows] = await Promise.all([
    read.categories(),
    read.brands(),
    read.products(),
  ]);
  const details = await read.details(rows);

  const products = rows.flatMap((row): Product[] => {
    try {
      const product = toProduct(row, details);
      // Checks its brand, category and spec values too.
      return parseCatalog({ categories, brands, products: [product] }).products;
    } catch (error) {
      reportSkipped(error);
      return [];
    }
  });
  return { categories, brands, products };
}

/**
 * `DATA_SOURCE=medusa`: the catalog port over Medusa's store API. It loads
 * the whole published catalog and applies the domain's own filters, sort and
 * accent-insensitive search, so both data sources behave the same. Fine for a
 * small catalog; past a few hundred products, move the query to the backend
 * (`GET /store/product-listings` in the API's contract map).
 *
 * One instance loads once: create one per request.
 */
export function createMedusaCatalogRepository(
  client: MedusaClient,
): CatalogRepository {
  let loading: Promise<CatalogRepository> | undefined;
  const loaded = () => {
    loading ??= loadCatalog(client).then(createInMemoryCatalogRepository);
    return loading;
  };

  return {
    listCategories: async () => (await loaded()).listCategories(),
    listBrands: async () => (await loaded()).listBrands(),
    listProducts: async (query) => (await loaded()).listProducts(query),
    getProductBySlug: async (slug) => (await loaded()).getProductBySlug(slug),
    getProductsBySlugs: async (slugs) =>
      (await loaded()).getProductsBySlugs(slugs),
    searchProducts: async (text) => (await loaded()).searchProducts(text),
  };
}
