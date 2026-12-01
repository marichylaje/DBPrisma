// Scryfall `legalities` keys, plus 'free' (no rules) and 'all' (no format filter).
// Keep in sync with the CHECK constraint in the add_user_deck_format migration
// and with the app (src/myComponents/UIKit/Buttons/FormatDropdown/formats.ts).
const SCRYFALL_LEGALITY_FORMATS = [
  'standard',
  'future',
  'historic',
  'timeless',
  'gladiator',
  'pioneer',
  'modern',
  'legacy',
  'pauper',
  'vintage',
  'penny',
  'commander',
  'oathbreaker',
  'standardbrawl',
  'brawl',
  'alchemy',
  'paupercommander',
  'duel',
  'oldschool',
  'premodern',
  'predh',
];

const DECK_FORMATS = [...SCRYFALL_LEGALITY_FORMATS, 'free', 'all'];
const DEFAULT_DECK_FORMAT = 'commander';

module.exports = { DECK_FORMATS, DEFAULT_DECK_FORMAT, SCRYFALL_LEGALITY_FORMATS };
