ALTER TABLE "Group"
  ADD COLUMN "driveBackupEnabledAt" TIMESTAMP(3),
  ADD COLUMN "driveBackupAccountId" UUID,
  ADD COLUMN "driveBackupFolderId" TEXT;

ALTER TABLE "Document"
  ADD COLUMN "driveBackupFileId" TEXT,
  ADD COLUMN "driveBackupCompletedAt" TIMESTAMP(3),
  ADD COLUMN "driveBackupRetryAt" TIMESTAMP(3);

CREATE INDEX "Document_drive_backup_pending_idx" ON "Document" ("createdAt")
WHERE "driveBackupCompletedAt" IS NULL;
