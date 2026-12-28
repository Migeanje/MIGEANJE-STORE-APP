// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCart } from "./cart-data";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

describe("loadCart without a cookie", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers null without building an adapter", async () => {
    // An unknown source makes any composition root throw.
    vi.stubEnv("DATA_SOURCE", "none");

    expect(await loadCart()).toBeNull();
  });
});
