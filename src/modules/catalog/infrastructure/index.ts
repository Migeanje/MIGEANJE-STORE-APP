// Composition root of the catalog module. `server-only` turns an import from
// a Client Component into a build error: this file reads server environment
// variables and builds the Medusa client.
import "server-only";
import { cache } from "react";
import type { CatalogRepository } from "@/modules/catalog/application/catalog-repository";
import { readDataSource } from "@/shared/lib/data-source";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { readMedusaConfig } from "@/shared/lib/medusa/config";
import { createMedusaCatalogRepository } from "./catalog.medusa";
import { createMockCatalogRepository } from "./catalog.mock";

let mockRepository: CatalogRepository | undefined;

// One per request: its containers share one load of the catalog.
const medusaRepository = cache(() =>
  createMedusaCatalogRepository(createMedusaClient(readMedusaConfig())),
);

/**
 * The catalog adapter selected by `DATA_SOURCE` (`mock` when unset or empty).
 * Server Components and server actions call this and pass the repository to
 * the use cases; nothing else imports an adapter. Throws for unknown values
 * and, with `medusa`, when a `MEDUSA_*` variable is missing.
 */
export function getCatalogRepository(): CatalogRepository {
  switch (readDataSource()) {
    case "mock":
      mockRepository ??= createMockCatalogRepository();
      return mockRepository;
    case "medusa":
      return medusaRepository();
  }
}
