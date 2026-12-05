ALTER TABLE "User"
  ADD COLUMN "temporaryPasswordHash" TEXT,
  ADD COLUMN "temporaryPasswordExpiresAt" TIMESTAMP(3),
  ADD COLUMN "passwordResetTokenHash" TEXT,
  ADD COLUMN "passwordResetTokenExpiresAt" TIMESTAMP(3);
