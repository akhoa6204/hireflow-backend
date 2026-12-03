CREATE UNIQUE INDEX IF NOT EXISTS one_lead_per_group
  ON "User" ("groupId") WHERE role = 'HR_LEAD' AND "groupId" IS NOT NULL
  AND status IN ('ACTIVE', 'INVITED', 'SUSPENDED');
ALTER TABLE "Job" ADD CONSTRAINT job_positive_headcount CHECK (headcount > 0);
ALTER TABLE "JobGroup" ADD CONSTRAINT job_group_positive_quota CHECK (quota > 0);
ALTER TABLE "Document" ADD CONSTRAINT document_size_limit CHECK (size BETWEEN 1 AND 5242880);
ALTER TABLE "Interview" ADD CONSTRAINT interview_dates CHECK ("endAt" > "startAt");
ALTER TABLE "Feedback" ADD CONSTRAINT feedback_scores CHECK (
  technical BETWEEN 1 AND 5 AND communication BETWEEN 1 AND 5 AND "problemSolving" BETWEEN 1 AND 5
);
