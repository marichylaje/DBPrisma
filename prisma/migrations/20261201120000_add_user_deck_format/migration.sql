-- Deck format for every user deck. Until now the app only allowed Commander,
-- so the column default also backfills every existing row with 'commander'.
ALTER TABLE "UserDeck"
ADD COLUMN "deckFormat" TEXT NOT NULL DEFAULT 'commander';

-- Keep in sync with lib/deckFormats.js (Scryfall legalities + 'free' + 'all').
ALTER TABLE "UserDeck"
ADD CONSTRAINT "UserDeck_deckFormat_check" CHECK ("deckFormat" IN (
  'standard', 'future', 'historic', 'timeless', 'gladiator', 'pioneer',
  'modern', 'legacy', 'pauper', 'vintage', 'penny', 'commander',
  'oathbreaker', 'standardbrawl', 'brawl', 'alchemy', 'paupercommander',
  'duel', 'oldschool', 'premodern', 'predh', 'free', 'all'
));
