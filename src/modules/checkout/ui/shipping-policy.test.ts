// @vitest-environment node
import { describe, expect, it } from "vitest";
import { shippingRateRows } from "./shipping-policy";

const NBSP = "\u00A0";

describe("shippingRateRows", () => {
  it("lists the rates checkout charges, per zone, for the shipping policy page", () => {
    expect(shippingRateRows()).toEqual([
      {
        zone: "lima_metro",
        name: "Lima Metropolitana",
        price: `S/${NBSP}10.00`,
        time: "24–48 h (días hábiles)",
      },
      {
        zone: "callao",
        name: "Callao",
        price: `S/${NBSP}12.00`,
        time: "24–48 h (días hábiles)",
      },
      {
        zone: "rest_of_peru",
        name: "Resto del Perú",
        price: `S/${NBSP}20.00`,
        time: "3–5 días hábiles",
      },
    ]);
  });
});

describe("shippingRateRows with the store's rates", () => {
  it("shows them", () => {
    const rows = shippingRateRows({
      lima_metro: { cost: 1500, transitDays: { min: 2, max: 3 } },
      callao: { cost: 1600, transitDays: { min: 2, max: 3 } },
      rest_of_peru: { cost: 1700, transitDays: { min: 4, max: 6 } },
    });

    expect(rows.map(({ price }) => price)).toEqual([
      "S/\u00A015.00",
      "S/\u00A016.00",
      "S/\u00A017.00",
    ]);
  });
});
