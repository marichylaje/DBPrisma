-- Commander Bracket computed by the client and persisted with each backed-up deck.
-- All columns are nullable; existing rows stay NULL (no backfill).
ALTER TABLE "UserDeck"
ADD COLUMN "bracketRating" DOUBLE PRECISION,
ADD COLUMN "officialBracket" INTEGER,
ADD COLUMN "bracketData" JSONB,
ADD COLUMN "bracketUpdatedAt" TIMESTAMP(3);

ALTER TABLE "UserDeck"
ADD CONSTRAINT "UserDeck_bracketRating_check" CHECK (
  "bracketRating" IS NULL
  OR ("bracketRating" BETWEEN 1 AND 5 AND ("bracketRating" * 2) = FLOOR("bracketRating" * 2))
);

ALTER TABLE "UserDeck"
ADD CONSTRAINT "UserDeck_officialBracket_check" CHECK (
  "officialBracket" IS NULL OR "officialBracket" BETWEEN 1 AND 5
);
