// @vitest-environment node
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isLuhnValid,
  normalizeCardNumber,
} from "@/modules/checkout/domain/payment-card";
import { createCulqiSimulator } from "../../../../scripts/culqi-simulator.mjs";
import {
  authenticateTestCard,
  TEST_CARDS,
  tokenizeTestCard,
} from "./simulated-card";

const { server, charges } = createCulqiSimulator();
let base = "";
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
});

function charge(card: string, extra: object = {}, source?: string) {
  return fetch(`${base}/v2/charges`, {
    method: "POST",
    headers: { authorization: "Bearer sk_test_simulated" },
    body: JSON.stringify({
      amount: 19990,
      currency_code: "PEN",
      email: "ana@correo.pe",
      source_id: source ?? tokenizeTestCard(normalizeCardNumber(card)),
      ...extra,
    }),
  });
}

describe("the simulated card", () => {
  it("offers cards the form accepts, and tokens without the card", () => {
    for (const { number } of TEST_CARDS) {
      const digits = normalizeCardNumber(number);
      expect(isLuhnValid(digits), number).toBe(true);
      const token = tokenizeTestCard(digits);
      expect(token).toMatch(/^tkn_test_\w{16}$/);
      expect(token).not.toContain(digits.slice(-4));
    }
    expect(tokenizeTestCard("5555555555554444")).toBeNull();
  });

  it("gets each outcome from the simulator", async () => {
    const approved = await charge("4111 1111 1111 1111");
    expect(approved.status).toBe(201);
    expect(await approved.json()).toMatchObject({
      object: "charge",
      capture: true,
      amount: 19990,
    });

    for (const [card, code] of [
      ["4000 0000 0000 0002", "insufficient_funds"],
      ["4000 0000 0000 0069", "expired_card"],
    ] as const) {
      const declined = await charge(card);
      expect(declined.status).toBe(402);
      expect(await declined.json()).toMatchObject({
        type: "card_error",
        decline_code: code,
      });
    }

    const token = tokenizeTestCard("4000002760003184") ?? "";
    expect(await (await charge("", {}, token)).json()).toEqual({
      action_code: "REVIEW",
    });
    const verified = await charge(
      "",
      { authentication_3DS: authenticateTestCard() },
      token,
    );
    expect(verified.status).toBe(201);

    const before = charges.length;
    await expect(charge("4000 0000 0000 0119")).rejects.toThrow();
    expect(charges).toHaveLength(before);
  });

  it("refuses a token twice and a wrong key", async () => {
    const token = tokenizeTestCard("4111111111111111") ?? "";
    expect((await charge("", {}, token)).status).toBe(201);
    expect((await charge("", {}, token)).status).toBe(422);
    expect((await fetch(`${base}/v2/charges`)).status).toBe(401);
  });
});
