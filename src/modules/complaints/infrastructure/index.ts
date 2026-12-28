// Composition root of the complaints module. `server-only` turns an import
// from a Client Component into a build error: complaint sheets hold personal
// data.
import "server-only";
import { getUbigeoDirectory } from "@/modules/checkout/infrastructure";
import {
  createComplaintBook,
  type Submissions,
} from "@/modules/complaints/application/complaint-book";
import type {
  ComplaintBook,
  ComplaintNotifier,
  ComplaintRepository,
} from "@/modules/complaints/application/ports";
import { business } from "@/shared/config/business";
import { readDataSource } from "@/shared/lib/data-source";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { readMedusaConfig } from "@/shared/lib/medusa/config";
import { requestIdentityHeaders } from "@/shared/lib/medusa/request-identity";
import { createMedusaComplaintBook } from "./complaint-book.medusa";
import { createInMemoryComplaintRepository } from "./in-memory-complaint-repository";
import {
  createMockComplaintNotifier,
  type MockComplaintNotifier,
} from "./mock-complaint-notifier";

// DEV ONLY: with DATA_SOURCE=mock, the book and the outbox live in this
// process's memory (on globalThis, so dev hot reloads keep them). Lost on
// restart, not shared between server instances: never a real Libro de
// Reclamaciones, which must keep every sheet (see the legal notes in
// complaint-copy.ts).
const MOCK_BOOK = Symbol.for("migeanje-store.complaints.mock-repository");
const MOCK_OUTBOX = Symbol.for("migeanje-store.complaints.mock-notifier");
const MOCK_SUBMISSIONS = Symbol.for(
  "migeanje-store.complaints.mock-submissions",
);
type MockComplaintsGlobal = typeof globalThis & {
  [MOCK_BOOK]?: ComplaintRepository;
  [MOCK_OUTBOX]?: MockComplaintNotifier;
  [MOCK_SUBMISSIONS]?: Submissions;
};

/** Medusa numbers, stores and emails the sheets itself. */
function mockOnly(what: string): never {
  throw new Error(`The ${what} only exists with DATA_SOURCE=mock.`);
}

/** The Libro de Reclamaciones of the data source selected by `DATA_SOURCE`. */
export function getComplaintBook(): ComplaintBook {
  switch (readDataSource()) {
    case "mock": {
      const global = globalThis as MockComplaintsGlobal;
      global[MOCK_SUBMISSIONS] ??= new Map();
      return createComplaintBook({
        submissions: global[MOCK_SUBMISSIONS],
        complaints: getComplaintRepository(),
        notifier: getComplaintNotifier(),
        ubigeo: getUbigeoDirectory(),
        provider: business,
      });
    }
    case "medusa":
      return createMedusaComplaintBook({
        client: createMedusaClient(readMedusaConfig()),
        ubigeo: getUbigeoDirectory(),
        clientHeaders: requestIdentityHeaders,
      });
  }
}

/** Where the mock keeps its sheets. */
export function getComplaintRepository(): ComplaintRepository {
  switch (readDataSource()) {
    case "mock": {
      const global = globalThis as MockComplaintsGlobal;
      global[MOCK_BOOK] ??= createInMemoryComplaintRepository();
      return global[MOCK_BOOK];
    }
    case "medusa":
      return mockOnly("complaint repository");
  }
}

function mockNotifier(): MockComplaintNotifier {
  const global = globalThis as MockComplaintsGlobal;
  global[MOCK_OUTBOX] ??= createMockComplaintNotifier();
  return global[MOCK_OUTBOX];
}

/** Sends the consumer's copy (an in-memory outbox with mock data). */
export function getComplaintNotifier(): ComplaintNotifier {
  switch (readDataSource()) {
    case "mock":
      return mockNotifier();
    case "medusa":
      return mockOnly("complaint outbox");
  }
}

/** True with mock data: the page says no real email is sent. */
export function isDemoComplaintBook(): boolean {
  return readDataSource() === "mock";
}

/** The mock outbox (copies "sent"); null unless DATA_SOURCE=mock. */
export function getComplaintOutbox(): MockComplaintNotifier | null {
  return readDataSource() === "mock" ? mockNotifier() : null;
}
