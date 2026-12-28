// @vitest-environment node
import { describe, expect, it } from "vitest";
import { aUbigeoTree } from "@/modules/checkout/testing/checkout-builders";
import { createInMemoryComplaintRepository } from "@/modules/complaints/infrastructure/in-memory-complaint-repository";
import {
  A_PROVIDER,
  aFileComplaintInput,
} from "@/modules/complaints/testing/complaint-builders";
import { createComplaintBook } from "./complaint-book";

const SUBMISSION = "0b9f4f7e-3c1a-4d2b-9e8f-7a6b5c4d3e2f";

function setup() {
  const complaints = createInMemoryComplaintRepository();
  const copies: string[] = [];
  let failure: Error | null = null;
  const book = createComplaintBook({
    complaints: {
      ...complaints,
      async file(complaint) {
        if (failure) throw failure;
        return complaints.file(complaint);
      },
    },
    notifier: { sendCopy: async (sheet) => void copies.push(sheet.number) },
    ubigeo: { tree: async () => aUbigeoTree() },
    provider: A_PROVIDER,
    submissions: new Map(),
  });
  return {
    book,
    copies,
    fail: (error: Error | null) => {
      failure = error;
    },
  };
}

describe("createComplaintBook", () => {
  it("files one Hoja per submission, even when it is sent twice at once", async () => {
    const { book, copies } = setup();
    const [first, second] = await Promise.all([
      book.file(SUBMISSION, aFileComplaintInput()),
      book.file(SUBMISSION, aFileComplaintInput()),
    ]);

    expect(first).toMatchObject({ ok: true });
    expect(second).toEqual(first);
    expect(copies).toHaveLength(1);
  });

  it("does not take another text for the same submission", async () => {
    const { book, copies } = setup();
    const input = aFileComplaintInput();
    await book.file(SUBMISSION, input);

    expect(
      await book.file(SUBMISSION, {
        ...input,
        claim: { ...input.claim, detail: "Otro texto." },
      }),
    ).toEqual({ ok: false, error: "already_filed" });
    expect(copies).toHaveLength(1);
  });

  it("files again a submission that failed", async () => {
    const { book, fail } = setup();
    fail(new Error("disk full"));
    await expect(book.file(SUBMISSION, aFileComplaintInput())).rejects.toThrow(
      "disk full",
    );

    fail(null);
    expect(await book.file(SUBMISSION, aFileComplaintInput())).toMatchObject({
      ok: true,
    });
  });
});
