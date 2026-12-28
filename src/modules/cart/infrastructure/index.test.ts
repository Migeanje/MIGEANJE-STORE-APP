// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCartRepository, getCartServices, getProductLookup } from "./index";

// Outside Next.js the real package throws on import; here it is a no-op.
vi.mock("server-only", () => ({}));

describe("cart composition root", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses one process-wide in-memory repository for DATA_SOURCE=mock (or unset)", () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    const repository = getCartRepository();

    vi.stubEnv("DATA_SOURCE", undefined);
    expect(getCartRepository()).toBe(repository);
  });

  it("keeps carts across calls", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    const cart = await getCartRepository().create();

    expect(await getCartRepository().get(cart.id)).toEqual(cart);
  });

  it("looks products up in the catalog of the same data source", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");

    expect(await getProductLookup().findOffer("ANK-A2688")).toMatchObject({
      unitPrice: 18990,
    });
    expect(getCartServices()).toEqual({
      carts: getCartRepository(),
      products: expect.objectContaining({ findOffer: expect.any(Function) }),
    });
  });

  it("builds the Medusa adapters for DATA_SOURCE=medusa, without calling it", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("DATA_SOURCE", "medusa");
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://medusa.test");
    vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test");

    expect(getCartServices()).toEqual({
      carts: expect.objectContaining({ save: expect.any(Function) }),
      products: expect.objectContaining({ findOffer: expect.any(Function) }),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("throws for an unknown DATA_SOURCE", () => {
    vi.stubEnv("DATA_SOURCE", "postgres");

    expect(() => getCartRepository()).toThrow(
      'Unknown DATA_SOURCE "postgres". Expected one of: mock, medusa',
    );
  });
});
