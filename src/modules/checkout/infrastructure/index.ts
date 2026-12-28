// Composition root of the checkout module. `server-only` turns an import from
// a Client Component into a build error: drafts hold personal data.
import "server-only";
import type {
  CheckoutDraftRepository,
  UbigeoDirectory,
} from "@/modules/checkout/application/ports";
import {
  SHIPPING_RATES,
  type ShippingRates,
} from "@/modules/checkout/domain/shipping";
import type { CardTokenization } from "@/modules/checkout/ui/token-payment";
import { readDataSource } from "@/shared/lib/data-source";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { readMedusaConfig } from "@/shared/lib/medusa/config";
import { createMedusaCheckoutDraftRepository } from "./checkout-draft.medusa";
import { createInMemoryCheckoutDraftRepository } from "./in-memory-checkout-draft-repository";
import { readMedusaShippingRates } from "./shipping-rates.medusa";
import { createMedusaUbigeoDirectory } from "./ubigeo.medusa";
import { createMockUbigeoDirectory } from "./ubigeo.mock";

// DEV ONLY: with DATA_SOURCE=mock, drafts live in this process's memory (on
// globalThis, so dev hot reloads keep them). Lost on restart, not shared
// between server instances.
const MOCK_DRAFTS = Symbol.for("migeanje-store.checkout.mock-drafts");
type MockDraftsGlobal = typeof globalThis & {
  [MOCK_DRAFTS]?: CheckoutDraftRepository;
};

function medusaClient() {
  return createMedusaClient(readMedusaConfig());
}

/** Checkout drafts of the data source selected by `DATA_SOURCE`. */
export function getCheckoutDraftRepository(): CheckoutDraftRepository {
  switch (readDataSource()) {
    case "mock": {
      const global = globalThis as MockDraftsGlobal;
      global[MOCK_DRAFTS] ??= createInMemoryCheckoutDraftRepository();
      return global[MOCK_DRAFTS];
    }
    case "medusa":
      return createMedusaCheckoutDraftRepository(medusaClient());
  }
}

/** Departamentos, provincias and distritos of the selected data source. */
export function getUbigeoDirectory(): UbigeoDirectory {
  switch (readDataSource()) {
    case "mock":
      return createMockUbigeoDirectory();
    case "medusa":
      return createMedusaUbigeoDirectory(medusaClient());
  }
}

/** What shipping costs per zone, in the selected data source. */
export async function getShippingRates(): Promise<ShippingRates> {
  switch (readDataSource()) {
    case "mock":
      return SHIPPING_RATES;
    case "medusa":
      return readMedusaShippingRates(medusaClient());
  }
}

/**
 * How the payment page turns cards into tokens; null when it does not (the
 * mock). Without `CULQI_PUBLIC_KEY` the card is simulated, which production
 * refuses. The key is public: it can only make tokens.
 */
export function getCardTokenization(): CardTokenization | null {
  if (readDataSource() === "mock") return null;
  const publicKey = process.env.CULQI_PUBLIC_KEY?.trim();
  if (publicKey) {
    // A secret key here would reach the browser.
    if (!publicKey.startsWith("pk_")) {
      throw new Error("CULQI_PUBLIC_KEY must start with pk_.");
    }
    return { provider: "culqi", publicKey };
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("CULQI_PUBLIC_KEY is required in production.");
  }
  return { provider: "simulated" };
}
