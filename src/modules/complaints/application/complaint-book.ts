import {
  type FileComplaintDeps,
  type FileComplaintInput,
  fileComplaint,
} from "./file-complaint";
import { findComplaintWithAccessToken } from "./find-complaint";
import type { ComplaintBook, FilingResult } from "./ports";

/** What each submission id filed, or is filing. */
export type Submissions = Map<
  string,
  { data: string; result: Promise<FilingResult> }
>;

/** `ComplaintBook` over a repository and a notifier of our own (the mock). */
export function createComplaintBook({
  submissions,
  ...services
}: FileComplaintDeps & { submissions: Submissions }): ComplaintBook {
  async function fileNew(input: FileComplaintInput): Promise<FilingResult> {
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
  }

  return {
    async file(submissionId, input) {
      const data = JSON.stringify(input);
      const known = submissions.get(submissionId);
      if (known) {
        return known.data === data
          ? known.result
          : { ok: false, error: "already_filed" };
      }
      const result = fileNew(input);
      submissions.set(submissionId, { data, result });
      // Only a filed Hoja uses its submission up.
      try {
        const outcome = await result;
        if (!outcome.ok) submissions.delete(submissionId);
        return outcome;
      } catch (error) {
        submissions.delete(submissionId);
        throw error;
      }
    },
    open: ({ number, accessToken }) =>
      findComplaintWithAccessToken(services.complaints, number, accessToken),
  };
}
