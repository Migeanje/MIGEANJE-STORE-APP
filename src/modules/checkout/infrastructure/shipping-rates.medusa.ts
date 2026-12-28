import * as z from "zod";
import {
  SHIPPING_ZONES,
  type ShippingRates,
} from "@/modules/checkout/domain/shipping";
import type { MedusaClient } from "@/shared/lib/medusa/client";
import { fromMajorUnits } from "@/shared/lib/money";

const ratesSchema = z.object({
  shipping_rates: z.array(
    z.object({
      zone: z.string(),
      /** In major units. */
      amount: z.number(),
      currency_code: z.literal("pen"),
      transit_days: z.object({ min: z.number(), max: z.number() }),
    }),
  ),
});

/** `DATA_SOURCE=medusa`: what the API charges per zone today. */
export async function readMedusaShippingRates(
  client: MedusaClient,
): Promise<ShippingRates> {
  const { shipping_rates } = await client.get("/store/shipping-rates", {
    schema: ratesSchema,
    revalidateSeconds: 60,
  });
  return Object.fromEntries(
    SHIPPING_ZONES.map((zone) => {
      const rate = shipping_rates.find((entry) => entry.zone === zone);
      if (!rate) throw new Error(`Medusa has no shipping rate for ${zone}.`);
      return [
        zone,
        { cost: fromMajorUnits(rate.amount), transitDays: rate.transit_days },
      ];
    }),
  ) as ShippingRates;
}
