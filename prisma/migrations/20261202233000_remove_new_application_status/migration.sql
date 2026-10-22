BEGIN;

CREATE TYPE "AppStatus_next" AS ENUM ('SCREENING', 'INTERVIEW', 'EVALUATION', 'OFFER', 'HIRED', 'REJECTED', 'WITHDRAWN');

ALTER TABLE "Application" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Application" ALTER COLUMN "status" TYPE "AppStatus_next"
  USING ((CASE WHEN "status"::text = 'NEW' THEN 'SCREENING' ELSE "status"::text END)::"AppStatus_next");

ALTER TABLE "StatusHistory"
  ALTER COLUMN "from" TYPE "AppStatus_next"
    USING ((CASE WHEN "from"::text = 'NEW' THEN 'SCREENING' ELSE "from"::text END)::"AppStatus_next"),
  ALTER COLUMN "to" TYPE "AppStatus_next"
    USING ((CASE WHEN "to"::text = 'NEW' THEN 'SCREENING' ELSE "to"::text END)::"AppStatus_next");

ALTER TABLE "DecisionProposal" ALTER COLUMN "proposedStatus" TYPE "AppStatus_next"
  USING ((CASE WHEN "proposedStatus"::text = 'NEW' THEN 'SCREENING' ELSE "proposedStatus"::text END)::"AppStatus_next");

DROP TYPE "AppStatus";
ALTER TYPE "AppStatus_next" RENAME TO "AppStatus";
ALTER TABLE "Application" ALTER COLUMN "status" SET DEFAULT 'SCREENING';

COMMIT;
