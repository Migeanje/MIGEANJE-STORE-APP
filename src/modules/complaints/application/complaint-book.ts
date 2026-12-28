import { type FileComplaintDeps, fileComplaint } from "./file-complaint";
import { findComplaintWithAccessToken } from "./find-complaint";
import type { ComplaintBook } from "./ports";

/**
 * `ComplaintBook` over a repository and a notifier of our own (the mock). It
 * answers at once, so a submission is never repeated by mistake.
 */
export function createComplaintBook(
  services: FileComplaintDeps,
): ComplaintBook {
  return {
    async file(_submissionId, input) {
      const result = await fileComplaint(services, input);
      if (!result.ok) return result;
      const { sheet, copy, copyFailure } = result;
      return {
        ok: true,
        access: { number: sheet.number, accessToken: sheet.accessToken },
        ...(copyFailure !== undefined && {
          copyProblem: { copy, failure: copyFailure },
        }),
      };
    },
    open: ({ number, accessToken }) =>
      findComplaintWithAccessToken(services.complaints, number, accessToken),
  };
}
