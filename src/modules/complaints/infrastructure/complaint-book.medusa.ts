import * as z from "zod";
import { DOCUMENT_TYPES } from "@/modules/checkout/domain/customer";
import { resolveUbigeo } from "@/modules/checkout/domain/ubigeo";
import type {
  ComplaintBook,
  UbigeoDirectory,
} from "@/modules/complaints/application/ports";
import {
  COMPLAINT_KINDS,
  COMPLAINT_NUMBER_PATTERN,
  type ComplaintSheet,
  GOOD_TYPES,
  RESPONSE_CHANNELS,
} from "@/modules/complaints/domain/complaint";
import {
  type MedusaClient,
  MedusaRequestError,
} from "@/shared/lib/medusa/client";
import { fromMajorUnits, toDecimalAmount } from "@/shared/lib/money";

/*
 * The Libro de Reclamaciones in the API (its ADR 0006). The API numbers,
 * dates and stores the sheet, identifies the provider, emails the copy and
 * alerts the owner. Sheets hold personal data: nothing here is cached or
 * logged.
 */

/** Filing also sends the copy by email before it answers. */
const FILE_TIMEOUT_MS = 30_000;

const filedSchema = z.object({
  complaint: z.object({
    number: z.string().regex(COMPLAINT_NUMBER_PATTERN),
    access_token: z.uuid(),
  }),
});

const sheetSchema = z.object({
  complaint: z.object({
    number: z.string(),
    filed_at: z.string(),
    response_due_date: z.string(),
    response_channel: z.enum(RESPONSE_CHANNELS),
    copy_sent_at: z.string().nullable(),
    provider: z.object({
      trade_name: z.string(),
      legal_name: z.string().nullable(),
      ruc: z.string().nullable(),
      address: z.string().nullable(),
    }),
    consumer: z.object({
      first_name: z.string(),
      last_name: z.string(),
      document_type: z.enum(DOCUMENT_TYPES),
      document_number: z.string(),
      email: z.string(),
      phone: z.string().nullable(),
      address_line: z.string(),
      distrito_code: z.string(),
      departamento_name: z.string(),
      provincia_name: z.string(),
      distrito_name: z.string(),
      guardian: z
        .object({
          full_name: z.string(),
          address: z.string().nullable(),
          phone: z.string().nullable(),
          email: z.string().nullable(),
        })
        .nullable(),
    }),
    goods: z.object({
      type: z.enum(GOOD_TYPES),
      order_number: z.string().nullable(),
      description: z.string().nullable(),
      /** In soles. */
      claimed_amount: z.number().nullable(),
    }),
    claim: z.object({
      kind: z.enum(COMPLAINT_KINDS),
      detail: z.string(),
      request: z.string().nullable(),
    }),
  }),
});

/** As filed: the API's dates and texts are not checked again. */
function toSheet(
  { complaint }: z.infer<typeof sheetSchema>,
  accessToken: string,
): ComplaintSheet {
  const { provider, consumer, goods, claim } = complaint;
  const { guardian, distrito_code: distrito } = consumer;
  return {
    number: complaint.number,
    accessToken,
    filedAt: complaint.filed_at,
    responseDueDate: complaint.response_due_date,
    provider: {
      tradeName: provider.trade_name,
      legalName: provider.legal_name,
      ruc: provider.ruc,
      address: provider.address,
    },
    consumer: {
      firstName: consumer.first_name,
      lastName: consumer.last_name,
      document: {
        type: consumer.document_type,
        number: consumer.document_number,
      },
      email: consumer.email,
      phone: consumer.phone,
      address: {
        line: consumer.address_line,
        // A distrito's code starts with those of its parents.
        ubigeo: {
          departamento: {
            code: distrito.slice(0, 2),
            name: consumer.departamento_name,
          },
          provincia: {
            code: distrito.slice(0, 4),
            name: consumer.provincia_name,
          },
          distrito: { code: distrito, name: consumer.distrito_name },
        },
      },
      guardian: guardian && {
        fullName: guardian.full_name,
        address: guardian.address,
        phone: guardian.phone,
        email: guardian.email,
      },
    },
    goods: {
      type: goods.type,
      orderNumber: goods.order_number,
      amount:
        goods.claimed_amount === null
          ? null
          : fromMajorUnits(goods.claimed_amount),
      description: goods.description,
    },
    claim,
    responseChannel: complaint.response_channel,
    declarationAccepted: true,
    copySentAt: complaint.copy_sent_at,
  };
}

export type MedusaComplaintBookDeps = {
  client: MedusaClient;
  ubigeo: UbigeoDirectory;
  /** Who is filing, for the API's limit per IP. */
  clientHeaders: () => Promise<Record<string, string>>;
};

export function createMedusaComplaintBook({
  client,
  ubigeo,
  clientHeaders,
}: MedusaComplaintBookDeps): ComplaintBook {
  return {
    async file(submissionId, input) {
      const { consumer, goods, claim } = input;
      const place = resolveUbigeo(await ubigeo.tree(), consumer.address.ubigeo);
      if (!place) return { ok: false, error: "unknown_ubigeo" };
      // Before sending: failing here files nothing.
      const headers = await clientHeaders();
      const { guardian } = consumer;
      const body = {
        submission_id: submissionId,
        response_channel: input.responseChannel,
        declaration_accepted: input.declarationAccepted,
        consumer: {
          first_name: consumer.firstName,
          last_name: consumer.lastName,
          document_type: consumer.document.type,
          document_number: consumer.document.number,
          email: consumer.email,
          phone: consumer.phone,
          address_line: consumer.address.line,
          distrito_code: place.distrito.code,
          guardian: guardian && {
            full_name: guardian.fullName,
            address: guardian.address,
            phone: guardian.phone,
            email: guardian.email,
          },
        },
        goods: {
          type: goods.type,
          order_number: goods.orderNumber,
          description: goods.description,
          claimed_amount:
            goods.amount === null
              ? null
              : Number(toDecimalAmount(goods.amount)),
        },
        claim: {
          kind: claim.kind,
          detail: claim.detail,
          request: claim.request,
        },
      };

      try {
        const { complaint } = await client.post("/store/complaints", {
          schema: filedSchema,
          body,
          headers,
          timeoutMs: FILE_TIMEOUT_MS,
        });
        return {
          ok: true,
          access: {
            number: complaint.number,
            accessToken: complaint.access_token,
          },
        };
      } catch (error) {
        if (error instanceof MedusaRequestError && error.status < 500) {
          if (error.status === 409)
            return { ok: false, error: "already_filed" };
          if (error.status === 429) return { ok: false, error: "too_many" };
          throw error;
        }
        return {
          ok: false,
          error: "unconfirmed",
          failure: error instanceof Error ? error.message : "unknown error",
        };
      }
    },

    async open({ number, accessToken }) {
      if (
        !COMPLAINT_NUMBER_PATTERN.test(number) ||
        !z.uuid().safeParse(accessToken).success
      ) {
        return null;
      }
      try {
        const answer = await client.get(`/store/complaints/${number}`, {
          schema: sheetSchema,
          headers: { "x-complaint-access-token": accessToken },
        });
        return toSheet(answer, accessToken);
      } catch (error) {
        // The API shows it for one hour, and never says why not.
        if (error instanceof MedusaRequestError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
  };
}
