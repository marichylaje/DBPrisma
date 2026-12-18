CREATE TABLE "WebHandoffCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebHandoffCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WebHandoffCode_codeHash_key" ON "WebHandoffCode"("codeHash");
CREATE INDEX "WebHandoffCode_userId_idx" ON "WebHandoffCode"("userId");
CREATE INDEX "WebHandoffCode_expiresAt_idx" ON "WebHandoffCode"("expiresAt");

ALTER TABLE "WebHandoffCode" ADD CONSTRAINT "WebHandoffCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
