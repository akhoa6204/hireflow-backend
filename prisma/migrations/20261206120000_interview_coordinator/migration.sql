ALTER TABLE "Interview" ADD COLUMN "coordinatorId" UUID;
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_coordinatorId_fkey"
  FOREIGN KEY ("coordinatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Interview_coordinatorId_status_idx" ON "Interview"("coordinatorId", "status");
