import * as z from "zod";
import type { CheckoutDraftRepository } from "@/modules/checkout/application/ports";
import {
  type CheckoutDraft,
  type ContactDetails,
  contactDetailsSchema,
} from "@/modules/checkout/domain/checkout-draft";
import { type Receipt, receiptSchema } from "@/modules/checkout/domain/receipt";
import {
  type MedusaClient,
  MedusaRequestError,
} from "@/shared/lib/medusa/client";
import { readMedusaPlaces } from "./ubigeo.medusa";

/*
 * The checkout draft over a Medusa cart (contract map of the API,
 * "Checkout"): the email and the address live on the cart, the document and
 * the comprobante in the cart's receipt request. The cart id is the
 * credential.
 */

const addressSchema = z.object({
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  phone: z.string().nullable(),
  address_1: z.string().nullable(),
  address_2: z.string().nullable(),
  /** The distrito's ubigeo code. */
  postal_code: z.string().nullable(),
});
const cartSchema = z.object({
  cart: z.object({
    completed_at: z.string().nullable(),
    email: z.string().nullable(),
    shipping_address: addressSchema.nullish(),
  }),
});
const CART_FIELDS = [
  "id",
  "completed_at",
  "email",
  ...Object.keys(addressSchema.shape).map((key) => `shipping_address.${key}`),
].join(",");

const receiptRequestSchema = z.object({
  receipt: z
    .object({
      type: z.enum(["boleta", "factura"]).nullable(),
      document_type: z.string().nullable(),
      document_number: z.string().nullable(),
      customer_name: z.string().nullable(),
      fiscal_address: z.string().nullable(),
    })
    .nullable(),
});
type ReceiptRequest = z.infer<typeof receiptRequestSchema>["receipt"];

const optionsSchema = z.object({
  shipping_options: z.array(z.object({ id: z.string() })),
});
const anything = z.unknown();

function toReceipt(request: ReceiptRequest): Receipt | null {
  if (!request?.type) return null;
  const parsed = receiptSchema.safeParse(
    request.type === "boleta"
      ? { type: "boleta" }
      : {
          type: "factura",
          ruc: request.document_number,
          businessName: request.customer_name,
          fiscalAddress: request.fiscal_address,
        },
  );
  return parsed.success ? parsed.data : null;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `DATA_SOURCE=medusa`: the draft of a cart, kept in Medusa. */
export function createMedusaCheckoutDraftRepository(
  client: MedusaClient,
): CheckoutDraftRepository {
  async function readContact(
    cart: z.infer<typeof cartSchema>["cart"],
    receipt: ReceiptRequest,
  ): Promise<ContactDetails | null> {
    const address = cart.shipping_address;
    if (!cart.email || !address?.postal_code || !receipt) return null;
    const places = await readMedusaPlaces(client);
    const parsed = contactDetailsSchema.safeParse({
      customer: {
        firstName: address.first_name,
        lastName: address.last_name,
        email: cart.email,
        phone: address.phone,
        document: {
          type: receipt.document_type,
          number: receipt.document_number,
        },
      },
      address: {
        line: address.address_1,
        reference: address.address_2 ?? "",
        ubigeo: places.resolve(address.postal_code),
      },
    });
    // Anything missing or no longer valid: the customer fills the step again.
    return parsed.success ? parsed.data : null;
  }

  async function get(cartId: string): Promise<CheckoutDraft | null> {
    try {
      const [{ cart }, { receipt }] = await Promise.all([
        client.get(`/store/carts/${cartId}`, {
          schema: cartSchema,
          query: { fields: CART_FIELDS },
        }),
        client.get(`/store/carts/${cartId}/receipt`, {
          schema: receiptRequestSchema,
        }),
      ]);
      if (cart.completed_at !== null) return null;
      return {
        cartId,
        contact: await readContact(cart, receipt),
        receipt: toReceipt(receipt),
      };
    } catch (error) {
      if (error instanceof MedusaRequestError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async function saveContact(cartId: string, contact: ContactDetails) {
    const { customer, address } = contact;
    const { distrito } = address.ubigeo;
    const places = await readMedusaPlaces(client);
    const medusaAddress = {
      first_name: customer.firstName,
      last_name: customer.lastName,
      phone: customer.phone,
      address_1: address.line,
      address_2: address.reference || null,
      city: distrito.name,
      province: places.subdivisionOf(distrito.code),
      postal_code: distrito.code,
      country_code: "pe",
    };
    await client.post(`/store/carts/${cartId}`, {
      schema: anything,
      body: {
        email: customer.email,
        shipping_address: medusaAddress,
        billing_address: medusaAddress,
      },
    });

    // The zone of the address leaves exactly one option: its rate.
    const { shipping_options } = await client.get("/store/shipping-options", {
      schema: optionsSchema,
      query: { cart_id: cartId },
    });
    const [option] = shipping_options;
    if (!option || shipping_options.length !== 1) {
      throw new Error(
        `Expected one shipping option for ${medusaAddress.province}, got ${shipping_options.length}.`,
      );
    }
    await client.post(`/store/carts/${cartId}/shipping-methods`, {
      schema: anything,
      body: { option_id: option.id },
    });

    // Last: with the document stored, the step counts as done.
    await client.post(`/store/carts/${cartId}/receipt`, {
      schema: anything,
      body: {
        type: null,
        document_type: customer.document.type,
        document_number: customer.document.number,
        customer_name: `${customer.firstName} ${customer.lastName}`,
      },
    });
  }

  function saveReceipt(cartId: string, receipt: Receipt) {
    return client.post(`/store/carts/${cartId}/receipt`, {
      schema: anything,
      body:
        receipt.type === "boleta"
          ? { type: "boleta" }
          : {
              type: "factura",
              document_number: receipt.ruc,
              customer_name: receipt.businessName,
              fiscal_address: receipt.fiscalAddress,
            },
    });
  }

  return {
    get,

    /** Sends the steps that changed. */
    async save(draft) {
      const before = await get(draft.cartId);
      if (!before) throw new Error("The cart to check out is gone.");
      const contactChanged = !same(draft.contact, before.contact);
      if (draft.contact && contactChanged) {
        await saveContact(draft.cartId, draft.contact);
      }
      // The API clears the comprobante when the contact is stored again.
      if (
        draft.receipt &&
        (contactChanged || !same(draft.receipt, before.receipt))
      ) {
        await saveReceipt(draft.cartId, draft.receipt);
      }
    },

    /** Nothing: a completed cart keeps its data and can no longer be used. */
    async delete() {},
  };
}
