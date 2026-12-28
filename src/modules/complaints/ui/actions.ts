"use server";

import { redirect } from "next/navigation";
import * as z from "zod";
import { CONTACT_MESSAGES } from "@/modules/checkout/ui/checkout-copy";
import {
  fieldErrorsOf,
  readFormValues,
} from "@/modules/checkout/ui/checkout-forms";
import type { FilingResult } from "@/modules/complaints/application/ports";
import { getComplaintBook } from "@/modules/complaints/infrastructure";
import { writeComplaintAccess } from "@/modules/complaints/infrastructure/complaint-access-cookie";
import {
  ALREADY_FILED,
  FILING_FAILURE,
  FILING_UNCONFIRMED,
  TOO_MANY_FILINGS,
} from "./complaint-copy";
import {
  COMPLAINT_FIELDS,
  type ComplaintFormState,
  complaintFormSchema,
} from "./complaint-form";
import { complaintReceiptPath } from "./complaint-paths";

/*
 * Server action of the Libro de Reclamaciones. The server validates the
 * Hoja with the same schema as the client (authoritative), files it under
 * the next correlative number, sends the copy and redirects to the
 * constancia (303 after the post, so it also works without JavaScript).
 */

/**
 * Files a Hoja de Reclamación. With `intent=ubigeo` (the no-JavaScript
 * "update" button) it only answers the values back, dropping a provincia or
 * distrito that no longer belongs to the selected parent.
 */
export async function fileComplaintAction(
  previous: ComplaintFormState,
  formData: FormData,
): Promise<ComplaintFormState> {
  const values = readFormValues(formData, COMPLAINT_FIELDS);

  if (formData.get("intent") === "ubigeo") {
    const provincia =
      values.departamento !== "" &&
      values.provincia.startsWith(values.departamento)
        ? values.provincia
        : "";
    const distrito =
      provincia !== "" && values.distrito.startsWith(provincia)
        ? values.distrito
        : "";
    return {
      values: { ...values, provincia, distrito },
      errors: {},
      formError: null,
      attempt: previous.attempt,
    };
  }

  const attempt = previous.attempt + 1;
  const parsed = complaintFormSchema.safeParse(values);
  if (!parsed.success) {
    return {
      values,
      errors: fieldErrorsOf(parsed.error),
      formError: null,
      attempt,
    };
  }

  // A missing or broken id never stops a Hoja: it only loses its protection
  // against being filed twice.
  const submissionId = z.uuid().safeParse(values.submissionId).success
    ? values.submissionId
    : crypto.randomUUID();
  const failed = (
    formError: ComplaintFormState["formError"],
    nextSubmissionId = submissionId,
  ): ComplaintFormState => ({
    values: { ...values, submissionId: nextSubmissionId },
    errors: {},
    formError,
    attempt,
  });

  let result: FilingResult;
  try {
    result = await getComplaintBook().file(submissionId, parsed.data);
  } catch (error) {
    // Nothing was filed: trying again is safe. The message only, never the
    // sheet (it carries personal data).
    console.error(
      "Filing a complaint failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return failed(FILING_FAILURE);
  }

  if (!result.ok) {
    switch (result.error) {
      case "unknown_ubigeo":
        return {
          values,
          errors: { distrito: CONTACT_MESSAGES.ubigeoUnknown },
          formError: null,
          attempt,
        };
      case "too_many":
        return failed(TOO_MANY_FILINGS);
      case "already_filed":
        return failed(ALREADY_FILED, crypto.randomUUID());
      case "unconfirmed":
        console.error(
          JSON.stringify({
            event: "complaint_filing_unconfirmed",
            submissionId,
            failure: result.failure,
          }),
        );
        return failed(FILING_UNCONFIRMED);
    }
  }

  const { access, copyProblem } = result;
  if (copyProblem) {
    // Filed, but the copy (or its record) failed: someone must resend it.
    // One structured event, without personal data.
    console.error(
      JSON.stringify({
        event:
          copyProblem.copy === "failed"
            ? "complaint_copy_failed"
            : "complaint_copy_not_recorded",
        complaintNumber: access.number,
        failure: copyProblem.failure,
      }),
    );
  }
  await writeComplaintAccess(access);
  redirect(complaintReceiptPath(access.number));
}
