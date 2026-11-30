-- Add KodeLokal SSO fields to User table (idempotent)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "ssoSub" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appRole" TEXT NOT NULL DEFAULT 'member';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appProfile" JSONB;

-- Create unique index on ssoSub
CREATE UNIQUE INDEX IF NOT EXISTS "User_ssoSub_key" ON "User"("ssoSub");
