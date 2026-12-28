// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import * as z from "zod";
import {
  createMedusaClient,
  MedusaRequestError,
  MedusaUnavailableError,
} from "./client";

const CONFIG = { backendUrl: "http://medusa.test", publishableKey: "pk_test" };
const schema = z.object({ count: z.number() });

function setup(answer: () => Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(answer);
  return { client: createMedusaClient(CONFIG, fetchMock), fetchMock };
}

describe("createMedusaClient", () => {
  it("sends the publishable key and returns the validated answer", async () => {
    const { client, fetchMock } = setup(async () =>
      Response.json({ count: 2, extra: true }),
    );

    await expect(client.get("/store/products", { schema })).resolves.toEqual({
      count: 2,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://medusa.test/store/products");
    expect(new Headers(init?.headers).get("x-publishable-api-key")).toBe(
      "pk_test",
    );
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("repeats array values with [] and skips undefined ones", async () => {
    const { client, fetchMock } = setup(async () =>
      Response.json({ count: 0 }),
    );

    await client.get("/store/products", {
      schema,
      query: { id: ["a", "b"], limit: 100, handle: undefined },
    });

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.getAll("id[]")).toEqual(["a", "b"]);
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.has("handle")).toBe(false);
  });

  it("does not cache unless a lifetime is given", async () => {
    const { client, fetchMock } = setup(async () =>
      Response.json({ count: 0 }),
    );

    await client.get("/store/a", { schema });
    await client.get("/store/b", { schema, revalidateSeconds: 60 });

    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      next: { revalidate: 60 },
    });
    expect(fetchMock.mock.calls[1][1]).not.toHaveProperty("cache");
  });

  it("throws the status and code of an error, not Medusa's message", async () => {
    const { client } = setup(async () =>
      Response.json(
        { type: "not_allowed", code: "quantity_limit", message: "internal" },
        { status: 400 },
      ),
    );

    const error = await client
      .get("/store/carts/cart_1", { schema })
      .catch((e) => e);
    expect(error).toBeInstanceOf(MedusaRequestError);
    expect(error).toMatchObject({
      status: 400,
      code: "quantity_limit",
      type: "not_allowed",
    });
    expect(error.message).not.toContain("internal");
  });

  it("reports an error whose body is not JSON", async () => {
    const { client } = setup(
      async () => new Response("<html>", { status: 502 }),
    );

    await expect(client.get("/store/a", { schema })).rejects.toMatchObject({
      status: 502,
      code: null,
      type: null,
    });
  });

  it("reports an unreachable backend", async () => {
    const { client } = setup(async () => {
      throw new TypeError("fetch failed");
    });

    await expect(client.get("/store/a", { schema })).rejects.toBeInstanceOf(
      MedusaUnavailableError,
    );
  });

  it("names the route when the answer breaks the contract", async () => {
    const { client } = setup(async () => Response.json({ count: "two" }));

    await expect(client.get("/store/a", { schema })).rejects.toThrow(
      /Unexpected answer from Medusa GET \/store\/a[\s\S]*count/,
    );
  });

  it("posts JSON and deletes, never cached", async () => {
    const { client, fetchMock } = setup(async () =>
      Response.json({ count: 1 }),
    );

    await client.post("/store/carts", { schema, body: { region_id: "reg" } });
    await client.delete("/store/carts/cart_1/line-items/li_1", { schema });

    const [post, remove] = fetchMock.mock.calls.map(([, init]) => init);
    expect(post).toMatchObject({
      method: "POST",
      body: '{"region_id":"reg"}',
      cache: "no-store",
    });
    expect(new Headers(post?.headers).get("content-type")).toBe(
      "application/json",
    );
    expect(remove).toMatchObject({ method: "DELETE", cache: "no-store" });
    expect(remove).not.toHaveProperty("body");
  });

  it("names the method of a failed request", async () => {
    const { client } = setup(async () =>
      Response.json({ code: "insufficient_inventory" }, { status: 400 }),
    );

    await expect(
      client.post("/store/carts", { schema, body: {} }),
    ).rejects.toThrow(
      "POST /store/carts answered 400 (insufficient_inventory)",
    );
  });
});
