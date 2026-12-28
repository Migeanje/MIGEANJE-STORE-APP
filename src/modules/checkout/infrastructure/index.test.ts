// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { CART_ID } from "@/modules/cart/testing/cart-builders";
import { SHIPPING_RATES } from "@/modules/checkout/domain/shipping";
import {
  getCardTokenization,
  getCheckoutDraftRepository,
  getShippingRates,
  getUbigeoDirectory,
} from "./index";

vi.mock("server-only", () => ({}));

describe("checkout composition root", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses one process-wide in-memory draft store for DATA_SOURCE=mock (or unset)", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    const drafts = getCheckoutDraftRepository();
    await drafts.save({ cartId: CART_ID, contact: null, receipt: null });

    vi.stubEnv("DATA_SOURCE", undefined);
    expect(getCheckoutDraftRepository()).toBe(drafts);
    expect(await getCheckoutDraftRepository().get(CART_ID)).toEqual({
      cartId: CART_ID,
      contact: null,
      receipt: null,
    });
  });

  it("serves the mock ubigeo", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    expect(await getUbigeoDirectory().tree()).toHaveLength(25);
  });

  it("builds the Medusa adapters for DATA_SOURCE=medusa, without calling it", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("DATA_SOURCE", "medusa");
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://medusa.test");
    vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test");

    expect(getCheckoutDraftRepository()).toHaveProperty("save");
    expect(getUbigeoDirectory()).toHaveProperty("tree");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("serves the mock shipping rates", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    expect(await getShippingRates()).toEqual(SHIPPING_RATES);
  });

  it("throws for an unknown DATA_SOURCE", () => {
    vi.stubEnv("DATA_SOURCE", "postgres");
    expect(() => getCheckoutDraftRepository()).toThrow(
      'Unknown DATA_SOURCE "postgres"',
    );
  });

  describe("getCardTokenization", () => {
    it("is off with mock data and simulated in development", () => {
      vi.stubEnv("DATA_SOURCE", "mock");
      expect(getCardTokenization()).toBeNull();

      vi.stubEnv("DATA_SOURCE", "medusa");
      vi.stubEnv("CULQI_PUBLIC_KEY", "");
      expect(getCardTokenization()).toEqual({ provider: "simulated" });
    });

    it("never simulates in production", () => {
      vi.stubEnv("DATA_SOURCE", "medusa");
      vi.stubEnv("CULQI_PUBLIC_KEY", "");
      vi.stubEnv("NODE_ENV", "production");
      expect(() => getCardTokenization()).toThrow("required in production");
    });

    it("takes only a public key, and never prints another", () => {
      vi.stubEnv("DATA_SOURCE", "medusa");
      vi.stubEnv("CULQI_PUBLIC_KEY", "pk_test_x");
      expect(getCardTokenization()).toEqual({
        provider: "culqi",
        publicKey: "pk_test_x",
      });

      vi.stubEnv("CULQI_PUBLIC_KEY", "sk_test_secret");
      expect(() => getCardTokenization()).toThrow("must start with pk_");
      expect(() => getCardTokenization()).not.toThrow("sk_test_secret");
    });
  });
});
