-- Cloud (published) decks of formats without a commander (Standard, free, ...).
-- Existing rows are all Commander decks, so the default backfills them with 'commander'.
ALTER TABLE "CloudDecks" ALTER COLUMN "commanderName" DROP NOT NULL;

ALTER TABLE "CloudDecks"
ADD COLUMN "deckFormat" TEXT NOT NULL DEFAULT 'commander';

-- Keep in sync with lib/deckFormats.js (same list as UserDeck_deckFormat_check).
ALTER TABLE "CloudDecks"
ADD CONSTRAINT "CloudDecks_deckFormat_check" CHECK ("deckFormat" IN (
  'standard', 'future', 'historic', 'timeless', 'gladiator', 'pioneer',
  'modern', 'legacy', 'pauper', 'vintage', 'penny', 'commander',
  'oathbreaker', 'standardbrawl', 'brawl', 'alchemy', 'paupercommander',
  'duel', 'oldschool', 'premodern', 'predh', 'free', 'all'
));
