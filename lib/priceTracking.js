const { prisma } = require('./prisma');
const {
  appendPrice,
  canonicalPriceKey,
  collectPrintingKeys,
  mergeHistories,
  priceEntryFromScryfall,
  printingKeyFromScryfallCard,
  scryfallIdentifier,
} = require('./priceHistory');

const SCRYFALL_BATCH_SIZE = 75;
const SEED_TIMEOUT_MS = 4000;

const chunk = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

// Un lote (máx. 75 claves canónicas) → Map clave → entrada de precio de hoy.
async function fetchPriceEntries(keys, { signal, timestamp = Date.now() } = {}) {
  const response = await fetch('https://api.scryfall.com/cards/collection', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'MTGCommanderDeckBuilder/1.0',
    },
    body: JSON.stringify({ identifiers: keys.map(scryfallIdentifier) }),
    signal,
  });
  if (!response.ok) throw new Error(`Scryfall HTTP ${response.status}`);

  const result = await response.json();
  const entries = new Map();
  for (const card of result.data || []) {
    const key = card && printingKeyFromScryfallCard(card);
    const entry = key && priceEntryFromScryfall(card, timestamp);
    if (entry) entries.set(key, entry);
  }
  return entries;
}

/**
 * Registra las impresiones nuevas de una colección para que su historial empiece ya
 * (sin esperar al job diario). Es "best effort": nunca debe romper el guardado.
 */
async function trackNewPrintings(previousCards, nextCards) {
  const previous = collectPrintingKeys(previousCards);
  const added = [...collectPrintingKeys(nextCards)].filter((key) => !previous.has(key));
  if (added.length === 0) return;

  const existing = new Set();
  for (const keys of chunk(added, 1000)) {
    const rows = await prisma.cardPriceHistory.findMany({
      where: { cardKey: { in: keys } },
      select: { cardKey: true },
    });
    rows.forEach((row) => existing.add(row.cardKey));
  }
  const missing = added.filter((key) => !existing.has(key));
  if (missing.length === 0) return;

  const now = new Date();
  let seeded = new Map();
  if (missing.length <= SCRYFALL_BATCH_SIZE) {
    try {
      seeded = await fetchPriceEntries(missing, {
        signal: AbortSignal.timeout(SEED_TIMEOUT_MS),
        timestamp: now.getTime(),
      });
    } catch (error) {
      console.warn('[PriceTracking] No se pudo sembrar el precio inicial:', error.message);
    }
  }

  await prisma.cardPriceHistory.createMany({
    data: missing.map((cardKey) => ({
      cardKey,
      history: seeded.has(cardKey) ? appendPrice([], seeded.get(cardKey)) : [],
      lastSeenAt: now,
    })),
    skipDuplicates: true,
  });
}

/**
 * Las filas antiguas usaban la clave completa de la colección (`Nombre|set|nº|id|acabado`),
 * por lo que la app no las encontraba. Se fusionan en la clave canónica de su impresión.
 */
async function migrateLegacyHistories() {
  const legacyRows = await prisma.cardPriceHistory.findMany({
    where: { NOT: { cardKey: { startsWith: 'printing:' } } },
    select: { cardKey: true, history: true },
  });
  const merged = new Map();
  const unusable = [];
  for (const row of legacyRows) {
    const key = canonicalPriceKey(row.cardKey);
    if (!key) {
      unusable.push(row.cardKey);
      continue;
    }
    merged.set(key, [...(merged.get(key) ?? []), ...(Array.isArray(row.history) ? row.history : [])]);
  }

  for (const [cardKey, legacyHistory] of merged) {
    const current = await prisma.cardPriceHistory.findUnique({
      where: { cardKey },
      select: { history: true },
    });
    const history = mergeHistories(current?.history, legacyHistory);
    await prisma.cardPriceHistory.upsert({
      where: { cardKey },
      create: { cardKey, history },
      update: { history },
    });
  }

  const migratedKeys = legacyRows.map((row) => row.cardKey);
  for (const keys of chunk(migratedKeys, 500)) {
    await prisma.cardPriceHistory.deleteMany({ where: { cardKey: { in: keys } } });
  }
  return { migrated: merged.size, removed: migratedKeys.length, unusable: unusable.length };
}

module.exports = {
  SCRYFALL_BATCH_SIZE,
  chunk,
  fetchPriceEntries,
  migrateLegacyHistories,
  trackNewPrintings,
};
