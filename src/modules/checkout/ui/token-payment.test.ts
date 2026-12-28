// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readPaymentQuote } from "./checkout-forms";
import { readCardToken, tokenPaymentData } from "./token-payment";

const TOKEN = { tokenId: "tkn_test_approv0000000000", deviceId: null };
const QUOTE = { total: 19990, fingerprint: "1a2b3c4d" };
const AUTHENTICATION = {
  eci: "05",
  xid: "x",
  cavv: "c",
  protocolVersion: "2.1.0",
};

describe("the posted token", () => {
  it("round-trips the token, the quote and the bank's answer", () => {
    const data = tokenPaymentData(
      { ...TOKEN, deviceId: "device" },
      QUOTE,
      AUTHENTICATION,
    );

    expect(readCardToken(data)).toEqual({
      tokenId: TOKEN.tokenId,
      deviceId: "device",
      authentication: AUTHENTICATION,
    });
    expect(readPaymentQuote(data)).toEqual(QUOTE);
    expect(readCardToken(tokenPaymentData(TOKEN, QUOTE))).toEqual({
      ...TOKEN,
      authentication: null,
    });
  });

  it.each([
    ["cardToken", ""],
    ["cardToken", "4111111111111111"],
    ["cardToken", "ype_test_0000000000000000"],
    ["cardToken", "tkn_test_a/../b"],
    ["cardDevice", "x".repeat(201)],
    ["acceptTerms", ""],
  ])("refuses %s=%s", (field, value) => {
    const data = tokenPaymentData(TOKEN, QUOTE);
    data.set(field, value);

    expect(readCardToken(data)).toBeNull();
  });

  it("drops a bank answer it does not recognize", () => {
    const data = tokenPaymentData(TOKEN, QUOTE);
    data.set("cardAuthentication", '{"eci":"05","extra":{"a":1}}');

    expect(readCardToken(data)?.authentication).toBeNull();
  });
});
