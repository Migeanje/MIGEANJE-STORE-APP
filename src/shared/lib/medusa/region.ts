import * as z from "zod";
import type { MedusaClient } from "./client";

const regionsSchema = z.object({
  regions: z.array(z.object({ id: z.string(), currency_code: z.string() })),
});

/** The region that sells in soles. It never changes in practice: cached. */
export async function penRegionId(client: MedusaClient): Promise<string> {
  const { regions } = await client.get("/store/regions", {
    schema: regionsSchema,
    query: { limit: 100 },
    revalidateSeconds: 60,
  });
  const region = regions.find(({ currency_code }) => currency_code === "pen");
  if (!region) throw new Error("Medusa has no region with currency pen.");
  return region.id;
}
