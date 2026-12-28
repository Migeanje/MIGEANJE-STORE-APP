// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { createMedusaCatalogRepository } from "./catalog.medusa";

/** A small backend: answers of the store routes the adapter reads. */
function product(id: string, handle: string, variants: string[]) {
  return {
    id,
    handle,
    title: `Producto ${handle}`,
    subtitle: null,
    description: "Un cargador.",
    collection: { handle: "anker", title: "Anker" },
    categories: [{ handle: "cargadores", name: "Cargadores" }],
    tags: [],
    options: [{ id: "opt_color", title: "Color" }],
    variants: variants.map((variant, index) => ({
      id: variant,
      title: `Color ${index}`,
      sku: variant.toUpperCase().replaceAll("_", "-"),
      variant_rank: index,
      options: [{ value: `Color ${index}`, option_id: "opt_color" }],
      calculated_price: { calculated_amount: 129.9, original_amount: 129.9 },
    })),
  };
}

function backend() {
  return {
    regions: [
      { id: "reg_us", currency_code: "usd" },
      { id: "reg_pe", currency_code: "pen" },
    ],
    categories: [
      { id: "pcat_1", handle: "cargadores", name: "Cargadores" },
      { id: "pcat_2", handle: "cables", name: "Cables" },
    ],
    collections: [{ handle: "anker", title: "Anker" }],
    products: [
      product("prod_1", "carga-rapida", ["variant_a", "variant_b"]),
      product("prod_2", "carga-lenta", ["variant_c"]),
    ],
    spec_schemas: ["pcat_1", "pcat_2"].map((category_id) => ({
      category_id,
      definitions: [
        {
          key: "maxPower",
          label: "Potencia máxima",
          unit: "W",
          kind: "number",
          filterable: true,
          comparable: true,
          rank: 10,
        },
        {
          key: "technology",
          label: "Tecnología",
          unit: null,
          kind: "text",
          filterable: true,
          comparable: true,
          rank: 20,
        },
      ],
    })),
    product_specs: [
      {
        product_id: "prod_1",
        specs: [{ key: "maxPower", value: 65 }],
      },
    ] as { product_id: string; specs: { key: string; value: unknown }[] }[],
    expert_reviews: [
      {
        product_id: "prod_1",
        verdict: "Compacto.",
        for_whom: ["Viajas seguido"],
        not_for: ["Cargas un laptop"],
        scores: [
          { criterion: "Potencia", rank: 10, score: 4, note: "Suficiente." },
        ],
      },
    ],
    variant_availability: [
      {
        variant_id: "variant_a",
        status: "in_stock",
        lead_time_days: null,
        max_quantity: 5,
      },
      {
        variant_id: "variant_b",
        status: "backorder",
        lead_time_days: { min: 15, max: 20 },
        max_quantity: 2,
      },
      {
        variant_id: "variant_c",
        status: "unavailable",
        lead_time_days: null,
        max_quantity: 0,
      },
    ],
  };
}

type Backend = ReturnType<typeof backend>;

function setup(change: (data: Backend) => void = () => {}) {
  const data = backend();
  change(data);
  const requests: URL[] = [];
  const page = (key: string, rows: unknown[], url: URL) => {
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 10);
    return {
      [key]: rows.slice(offset, offset + limit),
      count: rows.length,
    };
  };
  const batch = (key: string, idKey: string, rows: object[], url: URL) => {
    const ids = url.searchParams.getAll(`${idKey}[]`);
    if (ids.length === 0 || ids.length > 200) return null;
    return {
      [key]: rows.filter((row) =>
        ids.includes((row as Record<string, string>)[idKey] ?? ""),
      ),
    };
  };
  const answer = (url: URL): object | null => {
    switch (url.pathname) {
      case "/store/regions":
        return page("regions", data.regions, url);
      case "/store/product-categories":
        return page("product_categories", data.categories, url);
      case "/store/collections":
        return page("collections", data.collections, url);
      case "/store/products":
        return page("products", data.products, url);
      case "/store/spec-schemas":
        return batch("spec_schemas", "category_id", data.spec_schemas, url);
      case "/store/product-specs":
        return batch("product_specs", "product_id", data.product_specs, url);
      case "/store/expert-reviews":
        return batch("expert_reviews", "product_id", data.expert_reviews, url);
      case "/store/variant-availability":
        return batch(
          "variant_availability",
          "variant_id",
          data.variant_availability,
          url,
        );
      default:
        return null;
    }
  };
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    const body = answer(url);
    return body
      ? Response.json(body)
      : Response.json({ type: "invalid_data" }, { status: 400 });
  });
  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    fetchMock,
  );
  return {
    repository: createMedusaCatalogRepository(client),
    fetchMock,
    to: (path: string) => requests.filter(({ pathname }) => pathname === path),
  };
}

describe("createMedusaCatalogRepository", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists categories with their spec schema and brands", async () => {
    const { repository } = setup();

    const [category] = await repository.listCategories();
    expect(category).toEqual({
      slug: "cargadores",
      name: "Cargadores",
      specSchema: [
        {
          key: "maxPower",
          label: "Potencia máxima",
          unit: "W",
          kind: "number",
          filterable: true,
          comparable: true,
          order: 10,
        },
        {
          key: "technology",
          label: "Tecnología",
          kind: "text",
          filterable: true,
          comparable: true,
          order: 20,
        },
      ],
    });
    expect(await repository.listBrands()).toEqual([
      { slug: "anker", name: "Anker" },
    ]);
  });

  it("puts specs, reviews and availability on their product", async () => {
    const { repository } = setup();

    const found = await repository.getProductBySlug("carga-rapida");
    expect(found).toMatchObject({
      specs: { maxPower: 65 },
      expertReview: {
        verdict: "Compacto.",
        forWhom: ["Viajas seguido"],
        notFor: ["Cargas un laptop"],
        rubric: [{ criterion: "Potencia", score: 4, note: "Suficiente." }],
      },
    });
    expect(found?.variants.map(({ availability }) => availability)).toEqual([
      { status: "in_stock" },
      { status: "backorder", leadTimeDays: { min: 15, max: 20 } },
    ]);
    expect(
      (await repository.getProductBySlug("carga-lenta"))?.variants[0]
        ?.availability,
    ).toEqual({ status: "unavailable" });
    expect(await repository.getProductBySlug("nada")).toBeNull();
  });

  it("filters and searches without accents, like the mock", async () => {
    const { repository } = setup();

    const { items } = await repository.listProducts({
      categorySlug: "cargadores",
      filters: { availability: ["in_stock"] },
    });
    expect(items.map(({ slug }) => slug)).toEqual(["carga-rapida"]);
    expect(
      (await repository.searchProducts("LÉNTA")).map(({ slug }) => slug),
    ).toEqual(["carga-lenta"]);
  });

  it("asks for prices of the PEN region, in creation order", async () => {
    const { repository, to } = setup();

    await repository.listProducts();

    const [url] = to("/store/products");
    expect(url?.searchParams.get("region_id")).toBe("reg_pe");
    expect(url?.searchParams.get("order")).toBe("created_at");
    expect(url?.searchParams.get("fields")).toBe(
      "*variants.calculated_price,*categories",
    );
  });

  it("reads every page and splits the ids into batches", async () => {
    const { repository, to } = setup((data) => {
      data.products = Array.from({ length: 130 }, (_, index) =>
        product(`prod_${index}`, `producto-${index}`, [`v_${index}`]),
      );
      data.expert_reviews = [];
      data.product_specs = [];
      data.variant_availability = [];
    });

    expect((await repository.listProducts()).total).toBe(130);
    expect(to("/store/products")).toHaveLength(2);
    expect(to("/store/variant-availability")).toHaveLength(2);
  });

  it("loads once per repository and lets Next.js cache the answers", async () => {
    const { repository, fetchMock, to } = setup();

    await Promise.all([repository.listProducts(), repository.listBrands()]);
    await repository.searchProducts("carga");

    expect(to("/store/products")).toHaveLength(1);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ next: { revalidate: 60 } });
    }
  });

  it("leaves out a broken product and logs it, keeping the store open", async () => {
    const { repository } = setup((data) => {
      const [first] = data.products;
      if (first) first.categories = [];
      data.product_specs = [
        { product_id: "prod_2", specs: [{ key: "maxPower", value: 20 }] },
      ];
    });

    const { items } = await repository.listProducts();
    expect(items.map(({ slug }) => slug)).toEqual(["carga-lenta"]);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('Medusa product "carga-rapida"'),
    );
  });

  it("leaves out a product whose specs do not fit its category", async () => {
    const { repository } = setup((data) => {
      data.product_specs = [
        { product_id: "prod_1", specs: [{ key: "maxPower", value: "mucha" }] },
      ];
    });

    expect((await repository.listProducts()).total).toBe(1);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("maxPower"));
  });

  it("leaves out a category without a spec schema", async () => {
    const { repository } = setup((data) => {
      data.spec_schemas = data.spec_schemas.slice(0, 1);
    });

    expect((await repository.listCategories()).map(({ slug }) => slug)).toEqual(
      ["cargadores"],
    );
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('"cables"'));
  });

  it("works with an empty catalog, without asking for empty batches", async () => {
    const { repository, to } = setup((data) => {
      data.products = [];
    });

    expect((await repository.listProducts()).total).toBe(0);
    expect(to("/store/variant-availability")).toHaveLength(0);
  });

  it("fails when no region sells in PEN", async () => {
    const { repository } = setup((data) => {
      data.regions = [{ id: "reg_us", currency_code: "usd" }];
    });

    await expect(repository.listProducts()).rejects.toThrow(
      "Medusa has no region with currency pen",
    );
  });
});
