// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { aUbigeoTree } from "@/modules/checkout/testing/checkout-builders";
import {
  aComplaintSheet,
  aFileComplaintInput,
  COMPLAINT_ACCESS_TOKEN,
} from "@/modules/complaints/testing/complaint-builders";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { createMedusaComplaintBook } from "./complaint-book.medusa";

const SUBMISSION = "0b9f4f7e-3c1a-4d2b-9e8f-7a6b5c4d3e2f";
const NUMBER = "000000001-2026";

const FILED = {
  number: NUMBER,
  filed_at: "2026-10-03T15:00:00.000Z",
  response_due_date: "2026-10-23",
  access_token: COMPLAINT_ACCESS_TOKEN,
  copy: "sent",
};
/** The builder's sheet as the API answers it. */
const VIEW = {
  number: NUMBER,
  filed_at: "2026-10-03T15:00:00.000Z",
  response_due_date: "2026-10-23",
  response_channel: "email",
  copy_sent_at: null,
  provider: {
    trade_name: "Migeanje Store",
    legal_name: null,
    ruc: null,
    address: null,
  },
  consumer: {
    first_name: "Ana",
    last_name: "Pérez Quispe",
    document_type: "dni",
    document_number: "46027897",
    email: "ana@correo.pe",
    phone: "987654321",
    address_line: "Av. Larco 1234, dpto. 501",
    distrito_code: "150122",
    departamento_name: "Lima",
    provincia_name: "Lima",
    distrito_name: "Miraflores",
    guardian: null,
  },
  goods: {
    type: "producto",
    order_number: "MG-2026-000123",
    description: "Cargador Prime 100W, 3 puertos",
    claimed_amount: 189.9,
    currency_code: "pen",
  },
  claim: {
    kind: "reclamo",
    detail: "El cargador dejó de funcionar a la semana de recibirlo.",
    request: "Cambio del producto por uno nuevo.",
  },
};

function setup(answer: () => Response | Promise<Response>) {
  const calls: { route: string; headers: Headers; body: unknown }[] = [];
  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        route: `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`,
        headers: new Headers(init?.headers),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return answer();
    }),
  );
  return {
    calls,
    book: createMedusaComplaintBook({
      client,
      ubigeo: { tree: async () => aUbigeoTree() },
      clientHeaders: async () => ({ "x-forwarded-for": "190.12.3.4" }),
    }),
  };
}
const refuse =
  (status: number, code: string | null = null) =>
  () =>
    Response.json({ code, type: "x", message: "internal" }, { status });

describe("file", () => {
  it("files the Hoja once per submission, with the amount in soles", async () => {
    const { book, calls } = setup(() =>
      Response.json({ complaint: FILED }, { status: 201 }),
    );

    expect(await book.file(SUBMISSION, aFileComplaintInput())).toEqual({
      ok: true,
      access: { number: NUMBER, accessToken: COMPLAINT_ACCESS_TOKEN },
    });
    const { copy_sent_at: _, provider: __, ...sheet } = VIEW;
    const { departamento_name, provincia_name, distrito_name, ...consumer } =
      sheet.consumer;
    const { currency_code, ...goods } = sheet.goods;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.route).toBe("POST /store/complaints");
    expect(calls[0]?.headers.get("x-forwarded-for")).toBe("190.12.3.4");
    // The API refuses any key it does not know.
    expect(calls[0]?.body).toEqual({
      submission_id: SUBMISSION,
      response_channel: "email",
      declaration_accepted: true,
      consumer,
      goods,
      claim: sheet.claim,
    });
  });

  it("sends the representative of a minor and leaves optional data null", async () => {
    const { book, calls } = setup(() => Response.json({ complaint: FILED }));
    const input = aFileComplaintInput();

    await book.file(SUBMISSION, {
      ...input,
      consumer: {
        ...input.consumer,
        phone: null,
        guardian: {
          fullName: "Rosa Quispe",
          address: null,
          phone: null,
          email: "rosa@correo.pe",
        },
      },
      goods: {
        type: "servicio",
        orderNumber: null,
        amount: null,
        description: null,
      },
      claim: { ...input.claim, request: null },
    });
    expect(calls[0]?.body).toMatchObject({
      consumer: {
        phone: null,
        guardian: {
          full_name: "Rosa Quispe",
          address: null,
          phone: null,
          email: "rosa@correo.pe",
        },
      },
      goods: {
        type: "servicio",
        order_number: null,
        description: null,
        claimed_amount: null,
      },
      claim: { request: null },
    });
  });

  it("refuses an unknown distrito before sending anything", async () => {
    const { book, calls } = setup(refuse(500));
    const input = aFileComplaintInput();
    expect(
      await book.file(SUBMISSION, {
        ...input,
        consumer: {
          ...input.consumer,
          address: {
            line: "Av. Larco 1234",
            ubigeo: {
              departamento: "15",
              provincia: "1501",
              distrito: "150199",
            },
          },
        },
      }),
    ).toEqual({ ok: false, error: "unknown_ubigeo" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["the same submission with another text", refuse(409), "already_filed"],
    ["too many sheets", refuse(429, "throttled"), "too_many"],
    // The sheet may be filed: only the answer is missing.
    ["a 500", refuse(500), "unconfirmed"],
    [
      "no answer",
      () => {
        throw new TypeError("fetch failed");
      },
      "unconfirmed",
    ],
    ["an answer nobody expects", () => Response.json({}), "unconfirmed"],
  ])("tells %s", async (_, answer, error) => {
    const { book } = setup(answer);
    expect(await book.file(SUBMISSION, aFileComplaintInput())).toMatchObject({
      ok: false,
      error,
    });
  });

  it("throws when the API refuses the data: nothing was filed", async () => {
    await expect(
      setup(refuse(400)).book.file(SUBMISSION, aFileComplaintInput()),
    ).rejects.toThrow("400");
  });
});

describe("open", () => {
  const access = { number: NUMBER, accessToken: COMPLAINT_ACCESS_TOKEN };

  it("reads the constancia with the secret token in a header", async () => {
    const { book, calls } = setup(() => Response.json({ complaint: VIEW }));

    expect(await book.open(access)).toEqual(aComplaintSheet());
    expect(calls[0]?.route).toBe(`GET /store/complaints/${NUMBER}`);
    expect(calls[0]?.headers.get("x-complaint-access-token")).toBe(
      COMPLAINT_ACCESS_TOKEN,
    );
  });

  it("is null once expired or with a wrong token", async () => {
    expect(await setup(refuse(404)).book.open(access)).toBeNull();
  });

  it.each([
    { number: "../carts", accessToken: COMPLAINT_ACCESS_TOKEN },
    { number: NUMBER, accessToken: "x" },
  ])("asks nothing with a malformed access", async (malformed) => {
    const { book, calls } = setup(refuse(500));
    expect(await book.open(malformed)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
