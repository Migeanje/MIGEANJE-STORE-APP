// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { readMedusaShippingRates } from "./shipping-rates.medusa";

function rate(zone: string, amount: number) {
  return {
    zone,
    name: zone,
    amount,
    currency_code: "pen",
    transit_days: { min: 1, max: 2 },
  };
}

function read(shipping_rates: ReturnType<typeof rate>[]) {
  return readMedusaShippingRates(
    createMedusaClient(
      { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
      async () => Response.json({ shipping_rates }),
    ),
  );
}

describe("readMedusaShippingRates", () => {
  it("answers céntimos and transit days by zone", async () => {
    expect(
      await read([
        rate("callao", 12.5),
        rate("lima_metro", 10),
        rate("rest_of_peru", 20),
      ]),
    ).toEqual({
      lima_metro: { cost: 1000, transitDays: { min: 1, max: 2 } },
      callao: { cost: 1250, transitDays: { min: 1, max: 2 } },
      rest_of_peru: { cost: 2000, transitDays: { min: 1, max: 2 } },
    });
  });

  it("fails when a zone is missing or another currency comes", async () => {
    await expect(read([rate("callao", 12)])).rejects.toThrow("lima_metro");
    await expect(
      read([
        rate("callao", 12),
        rate("lima_metro", 10),
        { ...rate("rest_of_peru", 5), currency_code: "usd" },
      ]),
    ).rejects.toThrow("pen");
  });
});
