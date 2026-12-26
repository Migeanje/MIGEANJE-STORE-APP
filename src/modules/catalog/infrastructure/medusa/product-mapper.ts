import * as z from "zod";
import type { Availability } from "@/modules/catalog/domain/availability";
import type { Brand } from "@/modules/catalog/domain/brand";
import type { SpecValues } from "@/modules/catalog/domain/category";
import type { ExpertReview } from "@/modules/catalog/domain/expert-review";
import { type Product, productSchema } from "@/modules/catalog/domain/product";
import { fromMajorUnits } from "@/shared/lib/money";
import { placeholderImage } from "../placeholder-image";

/*
 * Anti-corruption layer between Medusa's store products and the catalog
 * domain (contract map of the API, "Catalog"). The schemas name only the
 * fields we use.
 */

export const medusaCollectionSchema = z.object({
  handle: z.string(),
  title: z.string(),
});

const medusaVariantSchema = z.object({
  id: z.string(),
  sku: z.string().nullable(),
  variant_rank: z.number().nullish(),
  options: z.array(
    z.object({ value: z.string(), option_id: z.string().nullable() }),
  ),
  /** In major units. Null for a variant without a price in the region. */
  calculated_price: z
    .object({
      calculated_amount: z.number().nullable(),
      original_amount: z.number().nullable(),
    })
    .nullish(),
});

export const medusaProductSchema = z.object({
  id: z.string(),
  handle: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  description: z.string().nullable(),
  collection: medusaCollectionSchema.nullish(),
  categories: z.array(z.object({ handle: z.string(), name: z.string() })),
  tags: z.array(z.object({ value: z.string() })),
  options: z.array(z.object({ id: z.string(), title: z.string() })),
  variants: z.array(medusaVariantSchema),
});

export type MedusaCollection = z.infer<typeof medusaCollectionSchema>;
export type MedusaProduct = z.infer<typeof medusaProductSchema>;
type MedusaVariant = z.infer<typeof medusaVariantSchema>;

/** What the custom routes add to the products. */
export type ProductDetailsById = {
  /** By variant id. */
  availability: ReadonlyMap<string, Availability>;
  /** By product id. */
  specs: ReadonlyMap<string, SpecValues>;
  /** By product id. */
  reviews: ReadonlyMap<string, ExpertReview>;
};

// Medusa requires an option on every product; the API's seed and the admin
// give this one to products that have none.
const DEFAULT_OPTION_TITLE = "Default option";

/**
 * The key of a variant option. Medusa options only have a title, e.g.
 * "Memoria unificada" -> "memoriaUnificada".
 */
export function optionKey(title: string): string {
  const words = title
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words
    .map((word, index) =>
      index === 0 ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`,
    )
    .join("");
}

/** Brands are product collections. */
export function toBrand({ handle, title }: MedusaCollection): Brand {
  return { slug: handle, name: title };
}

function toPrices({ calculated_price }: MedusaVariant) {
  const amount = calculated_price?.calculated_amount ?? null;
  if (amount === null) return {};
  const price = fromMajorUnits(amount);
  const original = fromMajorUnits(calculated_price?.original_amount ?? amount);
  return original > price ? { price, compareAt: original } : { price };
}

/**
 * A store product as a catalog product. Whatever cannot be sold for sure (no
 * price, no known availability) is unavailable. Throws an Error naming the
 * product when it breaks the catalog's rules, e.g. without brand or category.
 *
 * Medusa's own images are ignored for now: the seed has none, and they carry
 * no size (`next/image` needs one, plus an allowed host).
 */
export function toProduct(
  raw: MedusaProduct,
  details: ProductDetailsById,
): Product {
  const [category] = raw.categories;
  const categoryRef = category && {
    slug: category.handle,
    name: category.name,
  };
  const options = raw.options
    .filter(({ title }) => title !== DEFAULT_OPTION_TITLE)
    .map(({ id, title }) => ({ id, key: optionKey(title), label: title }));
  const review = details.reviews.get(raw.id);

  const result = productSchema.safeParse({
    slug: raw.handle,
    name: raw.title,
    ...(raw.subtitle && { model: raw.subtitle }),
    brand: raw.collection ? toBrand(raw.collection) : undefined,
    category: categoryRef,
    summary: raw.description,
    images: categoryRef ? [placeholderImage(categoryRef, raw.title)] : [],
    specs: details.specs.get(raw.id) ?? {},
    options: options.map(({ key, label }) => ({ key, label })),
    variants: [...raw.variants]
      .sort((a, b) => (a.variant_rank ?? 0) - (b.variant_rank ?? 0))
      .map((variant) => {
        const prices = toPrices(variant);
        return {
          sku: variant.sku,
          options: Object.fromEntries(
            options.flatMap(({ id, key }) => {
              const chosen = variant.options.find(
                ({ option_id }) => option_id === id,
              );
              return chosen ? [[key, chosen.value]] : [];
            }),
          ),
          ...prices,
          availability: (prices.price !== undefined &&
            details.availability.get(variant.id)) || { status: "unavailable" },
        };
      }),
    ...(review && { expertReview: review }),
    tags: raw.tags.map(({ value }) => value),
  });
  if (!result.success) {
    throw new Error(
      `Medusa product "${raw.handle}" does not fit the catalog:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}
