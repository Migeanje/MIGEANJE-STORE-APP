// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSignedInAccount } from "./account-session";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));

describe("loadSignedInAccount without a cookie", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers null without building an adapter", async () => {
    // An unknown source makes any composition root throw.
    vi.stubEnv("DATA_SOURCE", "none");

    expect(await loadSignedInAccount()).toBeNull();
  });
});
