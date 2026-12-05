BEGIN;

CREATE TYPE "JobStatus_next" AS ENUM ('DRAFT', 'OPEN', 'ON_HOLD', 'CLOSED');
ALTER TABLE "Job" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Job" ALTER COLUMN "status" TYPE "JobStatus_next"
  USING ((CASE WHEN "status"::text = 'ARCHIVED' THEN 'CLOSED' ELSE "status"::text END)::"JobStatus_next");
DROP TYPE "JobStatus";
ALTER TYPE "JobStatus_next" RENAME TO "JobStatus";
ALTER TABLE "Job" ALTER COLUMN "status" SET DEFAULT 'DRAFT';

COMMIT;
