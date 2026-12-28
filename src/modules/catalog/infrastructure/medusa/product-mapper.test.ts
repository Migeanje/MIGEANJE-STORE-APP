// @vitest-environment node
import { describe, expect, it } from "vitest";
import { BACKORDER_15_20 } from "@/modules/catalog/testing/catalog-builders";
import {
  medusaProductSchema,
  optionKey,
  type ProductDetailsById,
  toBrand,
  toProduct,
} from "./product-mapper";

const IN_STOCK = { status: "in_stock" } as const;

function rawVariant(id: string, sku: string, amount: number | null = 189.9) {
  return {
    id,
    sku,
    title: "Prime Charger 100W",
    options: [] as { value: string; option_id: string }[],
    calculated_price:
      amount === null
        ? null
        : { calculated_amount: amount, original_amount: amount },
  };
}

function rawProduct(overrides: Record<string, unknown> = {}) {
  return medusaProductSchema.parse({
    id: "prod_1",
    handle: "anker-prime-100w",
    title: "Prime Charger 100W",
    subtitle: "A2688",
    description: "Carga tres equipos a la vez.",
    collection: { handle: "anker", title: "Anker" },
    categories: [{ handle: "cargadores", name: "Cargadores" }],
    tags: [{ value: "gan" }],
    options: [{ id: "opt_default", title: "Default option" }],
    variants: [rawVariant("variant_1", "ANK-A2688")],
    ...overrides,
  });
}

function details(overrides: Partial<ProductDetailsById> = {}) {
  return {
    availability: new Map([["variant_1", IN_STOCK]]),
    specs: new Map([["prod_1", { maxPower: 100 }]]),
    reviews: new Map(),
    ...overrides,
  } satisfies ProductDetailsById;
}

describe("toProduct", () => {
  it("maps a single-variant product, without Medusa's default option", () => {
    expect(toProduct(rawProduct(), details())).toEqual({
      slug: "anker-prime-100w",
      name: "Prime Charger 100W",
      model: "A2688",
      brand: { slug: "anker", name: "Anker" },
      category: { slug: "cargadores", name: "Cargadores" },
      summary: "Carga tres equipos a la vez.",
      images: [
        {
          src: "/mock/products/cargadores.svg",
          alt: "Imagen referencial de Prime Charger 100W",
          width: 640,
          height: 640,
        },
      ],
      specs: { maxPower: 100 },
      options: [],
      variants: [
        {
          sku: "ANK-A2688",
          options: {},
          price: 18990,
          availability: IN_STOCK,
        },
      ],
      tags: ["gan"],
    });
  });

  it("maps options by title, whatever order the variant lists them in", () => {
    const product = toProduct(
      rawProduct({
        options: [
          { id: "opt_mem", title: "Memoria unificada" },
          { id: "opt_col", title: "Color" },
        ],
        variants: [
          {
            ...rawVariant("variant_1", "SKU-1"),
            options: [
              { value: "Negro", option_id: "opt_col" },
              { value: "16 GB", option_id: "opt_mem" },
            ],
          },
        ],
      }),
      details(),
    );

    expect(product.options).toEqual([
      { key: "memoriaUnificada", label: "Memoria unificada" },
      { key: "color", label: "Color" },
    ]);
    expect(product.variants[0]?.options).toEqual({
      memoriaUnificada: "16 GB",
      color: "Negro",
    });
  });

  it.each([
    [
      "follows the variant title",
      "M5 / 16 GB / Negro",
      ["Chip", "Memoria", "Color"],
    ],
    [
      "keeps Medusa's order for a free title",
      "Edición especial",
      ["Color", "Chip", "Memoria"],
    ],
  ])("orders options: %s", (_, title, labels) => {
    const product = toProduct(
      rawProduct({
        options: [
          { id: "opt_col", title: "Color" },
          { id: "opt_chip", title: "Chip" },
          { id: "opt_mem", title: "Memoria" },
        ],
        variants: [
          {
            ...rawVariant("variant_1", "SKU-1"),
            title,
            options: [
              { value: "Negro", option_id: "opt_col" },
              { value: "M5", option_id: "opt_chip" },
              { value: "16 GB", option_id: "opt_mem" },
            ],
          },
        ],
      }),
      details(),
    );

    expect(product.options.map(({ label }) => label)).toEqual(labels);
  });

  it("orders variants by rank", () => {
    const product = toProduct(
      rawProduct({
        options: [{ id: "opt_col", title: "Color" }],
        variants: ["B", "A"].map((code, index) => ({
          ...rawVariant(`variant_${code}`, `SKU-${code}`),
          variant_rank: 1 - index,
          options: [{ value: code, option_id: "opt_col" }],
        })),
      }),
      details(),
    );

    expect(product.variants.map(({ sku }) => sku)).toEqual(["SKU-A", "SKU-B"]);
  });

  it("keeps a higher original price as compareAt", () => {
    const withPrice = (calculated: number, original: number) =>
      toProduct(
        rawProduct({
          variants: [
            {
              ...rawVariant("variant_1", "SKU-1"),
              calculated_price: {
                calculated_amount: calculated,
                original_amount: original,
              },
            },
          ],
        }),
        details(),
      ).variants[0];

    expect(withPrice(129.9, 159.9)).toMatchObject({
      price: 12990,
      compareAt: 15990,
    });
    expect(withPrice(129.9, 129.9)).not.toHaveProperty("compareAt");
  });

  it("carries the backorder lead time", () => {
    const product = toProduct(
      rawProduct(),
      details({ availability: new Map([["variant_1", BACKORDER_15_20]]) }),
    );

    expect(product.variants[0]?.availability).toEqual(BACKORDER_15_20);
  });

  it("is unavailable without a price or without a known availability", () => {
    const unpriced = toProduct(
      rawProduct({ variants: [rawVariant("variant_1", "SKU-1", null)] }),
      details(),
    );
    expect(unpriced.variants[0]).toEqual({
      sku: "SKU-1",
      options: {},
      availability: { status: "unavailable" },
    });

    const unknown = toProduct(
      rawProduct(),
      details({ availability: new Map() }),
    );
    expect(unknown.variants[0]?.availability).toEqual({
      status: "unavailable",
    });
  });

  it("adds the expert review and tolerates a missing model and specs", () => {
    const review = {
      verdict: "Compacto.",
      forWhom: ["Viajas seguido"],
      notFor: ["Cargas un laptop"],
      rubric: [{ criterion: "Potencia", score: 4, note: "Suficiente." }],
    };
    const product = toProduct(
      rawProduct({ subtitle: null }),
      details({ specs: new Map(), reviews: new Map([["prod_1", review]]) }),
    );

    expect(product.expertReview).toEqual(review);
    expect(product).not.toHaveProperty("model");
    expect(product.specs).toEqual({});
  });

  it.each([
    ["no collection", { collection: null }],
    ["no category", { categories: [] }],
    ["no description", { description: null }],
    ["a variant without SKU", { variants: [rawVariant("variant_1", "")] }],
  ])("throws naming the product with %s", (_, overrides) => {
    expect(() => toProduct(rawProduct(overrides), details())).toThrow(
      'Medusa product "anker-prime-100w"',
    );
  });
});

describe("optionKey", () => {
  it.each([
    ["Color", "color"],
    ["Memoria unificada", "memoriaUnificada"],
    ["Tamaño de pantalla", "tamanoDePantalla"],
  ])("turns %s into %s", (title, key) => {
    expect(optionKey(title)).toBe(key);
  });
});

describe("toBrand", () => {
  it("maps a collection", () => {
    expect(toBrand({ handle: "ugreen", title: "UGREEN" })).toEqual({
      slug: "ugreen",
      name: "UGREEN",
    });
  });
});
