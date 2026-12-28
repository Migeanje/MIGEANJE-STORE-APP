// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCatalogRepository } from "./index";

// Outside Next.js the real package throws on import; here it is a no-op.
vi.mock("server-only", () => ({}));

describe("getCatalogRepository", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the mock adapter when DATA_SOURCE is unset or empty", async () => {
    vi.stubEnv("DATA_SOURCE", undefined);
    expect((await getCatalogRepository().listProducts()).total).toBe(19);

    vi.stubEnv("DATA_SOURCE", "");
    expect((await getCatalogRepository().listProducts()).total).toBe(19);
  });

  it("uses the mock adapter for DATA_SOURCE=mock, created once", () => {
    vi.stubEnv("DATA_SOURCE", "mock");

    expect(getCatalogRepository()).toBe(getCatalogRepository());
  });

  it("builds the Medusa adapter for DATA_SOURCE=medusa, without calling it", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("DATA_SOURCE", "medusa");
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://medusa.test");
    vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test");

    expect(getCatalogRepository()).toHaveProperty("listProducts");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("names the missing variable for DATA_SOURCE=medusa", () => {
    vi.stubEnv("DATA_SOURCE", "medusa");
    vi.stubEnv("MEDUSA_BACKEND_URL", "");

    expect(() => getCatalogRepository()).toThrow("MEDUSA_BACKEND_URL");
  });

  it("throws for an unknown DATA_SOURCE", () => {
    vi.stubEnv("DATA_SOURCE", "postgres");

    expect(() => getCatalogRepository()).toThrow(
      'Unknown DATA_SOURCE "postgres". Expected one of: mock, medusa',
    );
  });
});
