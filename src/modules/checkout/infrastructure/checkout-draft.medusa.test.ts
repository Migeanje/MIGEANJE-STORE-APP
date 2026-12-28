// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { saveContact } from "@/modules/checkout/application/save-contact";
import { saveReceipt } from "@/modules/checkout/application/save-receipt";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { MEDUSA_UBIGEO } from "../testing/medusa-ubigeo";
import { createMedusaCheckoutDraftRepository } from "./checkout-draft.medusa";
import { createMedusaUbigeoDirectory } from "./ubigeo.medusa";

const CART = "cart_01TEST";
const CUSTOMER = {
  firstName: "Ana",
  lastName: "Pérez",
  email: "ana@correo.pe",
  phone: "987654321",
  document: { type: "dni", number: "45678912" },
} as const;
const CONTACT = {
  customer: CUSTOMER,
  address: {
    line: "Av. Larco 1234",
    reference: "",
    ubigeo: { departamento: "15", provincia: "1501", distrito: "150122" },
  },
};
const BOLETA = { type: "boleta" } as const;

type Json = Record<string, unknown>;

/** A small Medusa: one cart with its address, shipping and receipt. */
function setup({ options = ["so_lima"], completed = false } = {}) {
  const cart: Json = {
    id: CART,
    completed_at: completed ? "2026-12-27T10:00:00Z" : null,
    email: null,
    shipping_address: null,
  };
  const state = { receipt: null as Json | null, option: null as unknown };
  const writes: [string, Json][] = [];

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const { pathname } = new URL(String(input));
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : null;
    const path = pathname.replace(`/store/carts/${CART}`, "") || "/";
    if (body) writes.push([path, body]);
    switch (`${init?.method ?? "GET"} ${path}`) {
      case "GET /":
        return Response.json({ cart });
      case "POST /":
        Object.assign(cart, body);
        return Response.json({ cart });
      case "GET /store/shipping-options":
        return Response.json({
          shipping_options: options.map((id) => ({ id })),
        });
      case "POST /shipping-methods":
        state.option = body?.option_id;
        return Response.json({ cart });
      case "POST /receipt":
        // Posting the contact again clears the type, as the API does.
        state.receipt = {
          fiscal_address: null,
          ...state.receipt,
          ...body,
        };
        return Response.json({ receipt: state.receipt });
      case "GET /receipt":
        return Response.json({ receipt: state.receipt });
      case "GET /store/ubigeo":
        return Response.json({ ubigeo: MEDUSA_UBIGEO });
      default:
        return Response.json({ type: "not_found" }, { status: 404 });
    }
  });
  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    fetchMock,
  );
  const drafts = createMedusaCheckoutDraftRepository(client);
  return {
    drafts,
    services: { drafts, ubigeo: createMedusaUbigeoDirectory(client) },
    cart,
    state,
    writes,
  };
}

describe("createMedusaCheckoutDraftRepository", () => {
  it("is null for an unknown or completed cart and empty for a new one", async () => {
    expect(await setup().drafts.get("cart_other")).toBeNull();
    expect(await setup({ completed: true }).drafts.get(CART)).toBeNull();
    expect(await setup().drafts.get(CART)).toEqual({
      cartId: CART,
      contact: null,
      receipt: null,
    });
  });

  it("stores the contact on the cart: address, shipping, then the document", async () => {
    const { services, writes } = setup();

    await saveContact(services, CART, CONTACT);

    const address = {
      first_name: "Ana",
      last_name: "Pérez",
      phone: "987654321",
      address_1: "Av. Larco 1234",
      address_2: null,
      city: "Miraflores",
      province: "pe-lma",
      postal_code: "150122",
      country_code: "pe",
    };
    expect(writes).toEqual([
      [
        "/",
        {
          email: "ana@correo.pe",
          shipping_address: address,
          billing_address: address,
        },
      ],
      ["/shipping-methods", { option_id: "so_lima" }],
      [
        "/receipt",
        {
          type: null,
          document_type: "dni",
          document_number: "45678912",
          customer_name: "Ana Pérez",
        },
      ],
    ]);
  });

  it("reads back what the customer saved", async () => {
    const { services, drafts } = setup();

    const saved = await saveContact(services, CART, CONTACT);
    if (!saved.ok) throw new Error("The distrito exists");
    expect(await drafts.get(CART)).toEqual(saved.draft);

    await saveReceipt(drafts, CART, BOLETA, { facturaEnabled: false });
    expect(await drafts.get(CART)).toEqual({ ...saved.draft, receipt: BOLETA });
  });

  it("sends only the receipt in its step", async () => {
    const { services, drafts, writes } = setup();
    await saveContact(services, CART, CONTACT);
    writes.length = 0;

    await saveReceipt(drafts, CART, BOLETA, { facturaEnabled: false });
    expect(writes).toEqual([["/receipt", { type: "boleta" }]]);
  });

  it("chooses the receipt again when the contact changes after it", async () => {
    const { services, drafts, writes, state } = setup();
    await saveContact(services, CART, CONTACT);
    await saveReceipt(drafts, CART, BOLETA, { facturaEnabled: false });
    writes.length = 0;

    await saveContact(services, CART, {
      ...CONTACT,
      customer: { ...CUSTOMER, phone: "912345678" },
    });
    expect(writes.map(([path]) => path)).toEqual([
      "/",
      "/shipping-methods",
      "/receipt",
      "/receipt",
    ]);
    expect(state.receipt).toMatchObject({ type: "boleta" });
  });

  it("sends nothing when nothing changed", async () => {
    const { services, writes } = setup();
    await saveContact(services, CART, CONTACT);
    writes.length = 0;

    await saveContact(services, CART, CONTACT);
    expect(writes).toEqual([]);
  });

  it.each([
    ["no option", []],
    ["more than one", ["so_a", "so_b"]],
  ])(
    "fails with %s for the address: the price would be a guess",
    async (_, options) => {
      const { services, state } = setup({ options });

      await expect(saveContact(services, CART, CONTACT)).rejects.toThrow(
        "one shipping option",
      );
      expect(state.receipt).toBeNull();
    },
  );

  it("asks for the contact again when the cart lacks part of it", async () => {
    const { services, drafts, cart } = setup();
    await saveContact(services, CART, CONTACT);

    cart.shipping_address = {
      ...(cart.shipping_address as Json),
      postal_code: "999999",
    };
    expect((await drafts.get(CART))?.contact).toBeNull();
  });
});
