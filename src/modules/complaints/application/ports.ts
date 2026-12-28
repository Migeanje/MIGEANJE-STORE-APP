import type { UbigeoDirectory } from "@/modules/checkout/application/ports";
import type {
  ComplaintSheet,
  NewComplaint,
} from "@/modules/complaints/domain/complaint";
import type { FileComplaintInput } from "./file-complaint";

export type { UbigeoDirectory };

/** What lets a browser open one sheet: its number plus a secret. */
export type ComplaintAccess = { number: string; accessToken: string };

export type FilingResult =
  | {
      ok: true;
      access: ComplaintAccess;
      /** Filed, but the copy or its record failed (for the server log). */
      copyProblem?: { copy: "sent" | "failed"; failure: string };
    }
  /** Nothing was filed. */
  | { ok: false; error: "unknown_ubigeo" | "too_many" }
  /** This submission was filed before with other data. */
  | { ok: false; error: "already_filed" }
  /** Nobody can say: sending the same submission again is safe. */
  | { ok: false; error: "unconfirmed"; failure: string };

/** Port: the Libro de Reclamaciones as the pages use it. */
export interface ComplaintBook {
  /**
   * Files a Hoja and sends its copy. The same submission id with the same
   * data answers the sheet already filed. Throws only when nothing was filed.
   */
  file(submissionId: string, input: FileComplaintInput): Promise<FilingResult>;
  /** The sheet of an access, or null when wrong or no longer valid. */
  open(access: ComplaintAccess): Promise<ComplaintSheet | null>;
}

/**
 * Port: the Libro de Reclamaciones itself, where filed sheets are kept (in
 * memory for `DATA_SOURCE=mock`; Medusa keeps its own). Sheets are legal
 * records: never deleted, and only the copy's delivery is recorded later.
 */
export interface ComplaintRepository {
  /**
   * Files the complaint under the next correlative number of its year (in
   * Lima) and returns the stored sheet. Numbering and storing happen in one
   * step, so a failure leaves no gap in the correlative.
   */
  file(complaint: NewComplaint): Promise<ComplaintSheet>;
  /** Records when the copy reached the consumer's email. */
  markCopySent(number: string, sentAt: string): Promise<void>;
  /** The sheet with this exact number, or null. */
  findByNumber(number: string): Promise<ComplaintSheet | null>;
}

/**
 * Port: sends the consumer a copy of the filed sheet to their email right
 * after filing (a mock outbox now, a real email provider later).
 */
export interface ComplaintNotifier {
  sendCopy(sheet: ComplaintSheet): Promise<void>;
}
