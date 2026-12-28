import * as z from "zod";
import type { MedusaClient } from "./client";

const variantAvailabilitySchema = z.object({
  variant_availability: z.array(
    z.intersection(
      z.object({ variant_id: z.string(), max_quantity: z.number() }),
      z.discriminatedUnion("status", [
        z.object({ status: z.literal("in_stock") }),
        z.object({
          status: z.literal("backorder"),
          lead_time_days: z.object({ min: z.number(), max: z.number() }),
        }),
        z.object({ status: z.literal("unavailable") }),
      ]),
    ),
  ),
});

type AvailabilityRow = z.infer<
  typeof variantAvailabilitySchema
>["variant_availability"][number];

/** The shape the catalog and the cart share for an availability. */
export type MedusaAvailability =
  | { status: "in_stock" }
  | { status: "backorder"; leadTimeDays: { min: number; max: number } }
  | { status: "unavailable" };

export type VariantAvailability = {
  variantId: string;
  availability: MedusaAvailability;
  /** Most units one cart line may have; 0 when unavailable. */
  maxQuantity: number;
};

function toAvailability(row: AvailabilityRow): MedusaAvailability {
  return row.status === "backorder"
    ? { status: "backorder", leadTimeDays: row.lead_time_days }
    : { status: row.status };
}

/**
 * What can be bought now, for up to 200 variants. The answer leaves out
 * unknown and unpublished ones: treat those as unavailable.
 */
export async function readVariantAvailability(
  client: MedusaClient,
  variantIds: readonly string[],
  options: { revalidateSeconds?: number } = {},
): Promise<VariantAvailability[]> {
  if (variantIds.length === 0) return [];
  const { variant_availability } = await client.get(
    "/store/variant-availability",
    {
      ...options,
      schema: variantAvailabilitySchema,
      query: { variant_id: variantIds },
    },
  );
  return variant_availability.map((row) => ({
    variantId: row.variant_id,
    availability: toAvailability(row),
    maxQuantity: row.max_quantity,
  }));
}
