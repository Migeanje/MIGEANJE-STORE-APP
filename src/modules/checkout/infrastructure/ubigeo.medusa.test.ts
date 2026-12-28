// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ubigeoTreeSchema } from "@/modules/checkout/domain/ubigeo";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { MEDUSA_UBIGEO } from "../testing/medusa-ubigeo";
import { createMedusaUbigeoDirectory, readMedusaPlaces } from "./ubigeo.medusa";

const client = createMedusaClient(
  { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
  async () => Response.json({ ubigeo: MEDUSA_UBIGEO }),
);

describe("createMedusaUbigeoDirectory", () => {
  it("answers the domain's tree, without the ISO codes", async () => {
    const tree = await createMedusaUbigeoDirectory(client).tree();

    expect(ubigeoTreeSchema.safeParse(tree).success).toBe(true);
    expect(tree[0]).toMatchObject({ code: "04", name: "Arequipa" });
    expect(tree[0]).not.toHaveProperty("iso_3166_2");
  });
});

describe("readMedusaPlaces", () => {
  it("resolves a distrito code to its three places", async () => {
    const places = await readMedusaPlaces(client);

    expect(places.resolve("150122")).toEqual({
      departamento: { code: "15", name: "Lima" },
      provincia: { code: "1501", name: "Lima" },
      distrito: { code: "150122", name: "Miraflores" },
    });
    expect(places.resolve("999999")).toBeNull();
    expect(places.resolve("")).toBeNull();
  });

  it("tells Lima Metropolitana from the rest of Lima", async () => {
    const places = await readMedusaPlaces(client);

    expect(places.subdivisionOf("150122")).toBe("pe-lma");
    expect(places.subdivisionOf("150501")).toBe("pe-lim");
    expect(places.subdivisionOf("040103")).toBe("pe-are");
    expect(() => places.subdivisionOf("999999")).toThrow("999999");
  });
});
