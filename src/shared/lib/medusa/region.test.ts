// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createMedusaClient } from "./client";
import { penRegionId } from "./region";

function clientWith(regions: { id: string; currency_code: string }[]) {
  return createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    async () => Response.json({ regions }),
  );
}

describe("penRegionId", () => {
  it("answers the region that sells in PEN", async () => {
    await expect(
      penRegionId(
        clientWith([
          { id: "reg_us", currency_code: "usd" },
          { id: "reg_pe", currency_code: "pen" },
        ]),
      ),
    ).resolves.toBe("reg_pe");
  });

  it("fails without one", async () => {
    await expect(penRegionId(clientWith([]))).rejects.toThrow(
      "Medusa has no region with currency pen",
    );
  });
});
