// Read-only summaries Home requests for the selected patient.
export const isHomeSummaryRead = (path: string) =>
  /^\/api\/patients\/[^/]+\/(sharing-links|access|measurement-workspace|documents|review-queue)$/.test(
    path,
  );
