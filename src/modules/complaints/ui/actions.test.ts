// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComplaintBook } from "@/modules/complaints/application/ports";
import { COMPLAINT_ACCESS_COOKIE } from "@/modules/complaints/infrastructure/complaint-access-cookie";
import { fileComplaintAction } from "./actions";
import { complaintFormInitialState } from "./complaint-form";

vi.mock("server-only", () => ({}));

const jar = new Map<string, string>();
const setCookie = vi.fn(
  (name: string, value: string, _options?: Record<string, unknown>) =>
    jar.set(name, value),
);
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: setCookie,
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

// A fresh book per test (the mock book lives on globalThis).
const repository = vi.hoisted(() => ({
  fail: false,
  /** Stands in for the backend's book. */
  medusa: null as null | ComplaintBook,
}));
vi.mock("@/modules/complaints/infrastructure", async () => {
  const { createInMemoryComplaintRepository } = await import(
    "@/modules/complaints/infrastructure/in-memory-complaint-repository"
  );
  const { createMockComplaintNotifier } = await import(
    "@/modules/complaints/infrastructure/mock-complaint-notifier"
  );
  let book = createInMemoryComplaintRepository();
  let notifier = createMockComplaintNotifier({ log: () => {} });
  const { createComplaintBook } = await import(
    "@/modules/complaints/application/complaint-book"
  );
  const { getUbigeoDirectory } = await import(
    "@/modules/checkout/infrastructure"
  );
  const { business } = await import("@/shared/config/business");
  const getComplaintRepository = () =>
    repository.fail
      ? {
          ...book,
          file: async () => {
            throw new Error("disk full");
          },
        }
      : book;
  return {
    getComplaintBook: () =>
      repository.medusa ??
      createComplaintBook({
        submissions: new Map(),
        complaints: getComplaintRepository(),
        notifier,
        ubigeo: getUbigeoDirectory(),
        provider: business,
      }),
    getComplaintRepository,
    reset() {
      book = createInMemoryComplaintRepository();
      notifier = createMockComplaintNotifier({ log: () => {} });
    },
    getComplaintNotifier: () => notifier,
    getComplaintOutbox: () => notifier,
  };
});

const infrastructure = await import("@/modules/complaints/infrastructure");

const FILLED = {
  firstName: "Ana",
  lastName: "Pérez Quispe",
  documentType: "dni",
  documentNumber: "46027897",
  email: "ana@correo.pe",
  phone: "987654321",
  addressLine: "Av. Larco 1234, dpto. 501",
  departamento: "15",
  provincia: "1501",
  distrito: "150122",
  goodType: "producto",
  orderNumber: "MG-2026-000123",
  amount: "189.90",
  goodDescription: "Cargador Prime 100W",
  kind: "reclamo",
  detail: "Dejó de funcionar.",
  request: "Cambio del producto.",
  responseChannel: "email",
  acceptDeclaration: "si",
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const match = /^NEXT_REDIRECT:(.*)$/.exec((error as Error).message);
    if (match?.[1]) return match[1];
    throw error;
  }
  throw new Error("expected a redirect");
}

beforeEach(() => {
  jar.clear();
  setCookie.mockClear();
  repository.fail = false;
  repository.medusa = null;
  (infrastructure as unknown as { reset(): void }).reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fileComplaintAction", () => {
  it("files the sheet, sends the copy and opens the constancia", async () => {
    const path = await redirectOf(
      fileComplaintAction(complaintFormInitialState(), form(FILLED)),
    );

    expect(path).toMatch(
      /^\/libro-de-reclamaciones\/constancia\/000000001-\d{4}$/,
    );
    const number = path.split("/").pop() as string;
    const [cookieNumber, token] = (
      jar.get(COMPLAINT_ACCESS_COOKIE) ?? ""
    ).split(".");
    expect(cookieNumber).toBe(number);
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(setCookie.mock.calls[0]?.[2]).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      maxAge: 3600,
    });
    const outbox = await infrastructure.getComplaintOutbox()?.outbox();
    expect(outbox?.map((message) => message.to)).toEqual(["ana@correo.pe"]);
    const sheet = await infrastructure
      .getComplaintRepository()
      .findByNumber(number);
    expect(sheet?.copySentAt).not.toBeNull();
    expect(sheet?.provider.tradeName).toBe("Migeanje Store");
  });

  it("answers the field errors (server-authoritative) with what was typed", async () => {
    const state = await fileComplaintAction(
      complaintFormInitialState(),
      form({ ...FILLED, documentNumber: "123", acceptDeclaration: "" }),
    );

    expect(state.attempt).toBe(1);
    expect(state.errors).toEqual({
      documentNumber: "El DNI tiene 8 dígitos.",
      acceptDeclaration:
        "Confirma que los datos y hechos son verdaderos para enviar tu Hoja.",
    });
    expect(state.values.detail).toBe("Dejó de funcionar.");
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("refuses a distrito the directory does not know", async () => {
    const state = await fileComplaintAction(
      complaintFormInitialState(),
      form({
        ...FILLED,
        departamento: "15",
        provincia: "1501",
        distrito: "150199",
      }),
    );

    expect(state.errors).toEqual({
      distrito: "No encontramos ese distrito. Elige tu ubicación de nuevo.",
    });
  });

  it("re-renders the ubigeo options without JavaScript, filing nothing", async () => {
    const state = await fileComplaintAction(
      complaintFormInitialState(),
      form({
        ...FILLED,
        intent: "ubigeo",
        departamento: "04",
        provincia: "1501",
        distrito: "150122",
      }),
    );

    expect(state.values).toMatchObject({
      departamento: "04",
      provincia: "",
      distrito: "",
      detail: "Dejó de funcionar.",
    });
    expect(state.errors).toEqual({});
    expect(state.attempt).toBe(0);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it("says nothing was filed when the book fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    repository.fail = true;

    const state = await fileComplaintAction(
      complaintFormInitialState(),
      form(FILLED),
    );

    expect(state.formError).toEqual({
      title: "No pudimos registrar tu Hoja de Reclamación",
      message:
        "Algo salió mal de nuestro lado y tu reclamo o queja no se registró. Espera un momento e inténtalo de nuevo.",
    });
    expect(setCookie).not.toHaveBeenCalled();
  });

  describe("with a backend that files once per submission", () => {
    const SUBMISSION = "0b9f4f7e-3c1a-4d2b-9e8f-7a6b5c4d3e2f";
    const send = (submissionId: string) =>
      fileComplaintAction(
        complaintFormInitialState(),
        form({ ...FILLED, submissionId }),
      );
    function answering(result: Awaited<ReturnType<ComplaintBook["file"]>>) {
      const file = vi.fn<ComplaintBook["file"]>(async () => result);
      repository.medusa = { file, open: async () => null };
      return file;
    }

    it("sends the page's submission, and a new one when it is missing", async () => {
      const file = answering({ ok: false, error: "too_many" });

      const state = await send(SUBMISSION);
      expect(file.mock.calls[0]?.[0]).toBe(SUBMISSION);
      expect(state.values.submissionId).toBe(SUBMISSION);
      expect(state.formError?.message).toContain("Espera unos minutos");

      await send("junk");
      expect(file.mock.calls[1]?.[0]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("keeps the submission after an uncertain answer: sending again is safe", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      answering({ ok: false, error: "unconfirmed", failure: "down" });

      const state = await send(SUBMISSION);
      expect(state.values.submissionId).toBe(SUBMISSION);
      expect(state.formError?.message).toContain("no se duplicará");
      expect(state.formError?.message).not.toContain("no se registró");
    });

    it("says an earlier version was filed, and makes the next one a new Hoja", async () => {
      answering({ ok: false, error: "already_filed" });

      const state = await send(SUBMISSION);
      expect(state.formError?.message).toContain("ya quedó registrada");
      expect(state.values.submissionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(state.values.submissionId).not.toBe(SUBMISSION);
      expect(state.values.detail).toBe("Dejó de funcionar.");
    });
  });

  it("still opens the constancia when the copy fails, logging no personal data", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(
      infrastructure.getComplaintNotifier(),
      "sendCopy",
    ).mockRejectedValue(new Error("SMTP down"));

    const path = await redirectOf(
      fileComplaintAction(complaintFormInitialState(), form(FILLED)),
    );

    expect(path).toMatch(/constancia\/000000001-/);
    const line = String(error.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      event: "complaint_copy_failed",
      failure: "SMTP down",
    });
    expect(line).not.toContain("ana@");
    expect(line).not.toContain("46027897");
  });
});
