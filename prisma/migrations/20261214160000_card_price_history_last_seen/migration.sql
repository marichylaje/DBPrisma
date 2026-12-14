-- Last time any user collection contained the card. Existing rows start "seen now" so they
-- get the full grace period before being considered orphaned.
ALTER TABLE "CardPriceHistory"
ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "CardPriceHistory_lastSeenAt_idx" ON "CardPriceHistory"("lastSeenAt");
