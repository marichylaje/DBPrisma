// Historial de precios por impresión (set + número de coleccionista), compartido entre usuarios.

const DAY_MS = 24 * 60 * 60 * 1000;

// Las últimas entradas se guardan siempre una por día.
const RECENT_DAILY_ENTRIES = 5;
// Al llegar a 30 días seguidos se descarta una de cada dos entradas antiguas.
const FIRST_THINNING_AT = 30;
// 5 diarias + 23 semanales + 22 mensuales.
const WEEKLY_SLOTS = 23;
const MONTHLY_SLOTS = 22;
const MAX_ENTRIES = RECENT_DAILY_ENTRIES + WEEKLY_SLOTS + MONTHLY_SLOTS;

const CANONICAL_KEY = /^printing:[a-z0-9]{2,8}:[^:|]+$/;
const SET_CODE = /^[a-z0-9]{2,8}$/i;

/**
 * Clave estable de una impresión. Acepta claves de colección (`Nombre|set|nº`,
 * `Nombre|set|nº|id|acabado`) y claves ya canónicas. Devuelve null si no hay set + nº.
 */
function canonicalPriceKey(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  if (CANONICAL_KEY.test(value)) return value;

  const [, set, collectorNumber] = value.split('|').map((part) => part.trim());
  if (!set || !collectorNumber || !SET_CODE.test(set)) return null;
  if (collectorNumber.includes(':')) return null;
  return `printing:${set}:${collectorNumber}`;
}

function scryfallIdentifier(canonicalKey) {
  const [, set, ...rest] = canonicalKey.split(':');
  return { set, collector_number: rest.join(':') };
}

function printingKeyFromScryfallCard(card) {
  return canonicalPriceKey(`|${card.set}|${card.collector_number}`);
}

function collectPrintingKeys(cards) {
  const keys = new Set();
  if (!Array.isArray(cards)) return keys;
  for (const card of cards) {
    const key = canonicalPriceKey(card);
    if (key) keys.add(key);
  }
  return keys;
}

const dayNumber = (timestamp) => Math.floor(timestamp / DAY_MS);
// Semanas que empiezan en lunes (el día 0 del epoch fue jueves).
const weekNumber = (timestamp) => Math.floor((dayNumber(timestamp) + 3) / 7);
const monthNumber = (timestamp) => {
  const date = new Date(timestamp);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};

// Ordena, descarta entradas inválidas y deja una sola entrada por día UTC (la más reciente).
function normalizeHistory(history) {
  const sorted = (Array.isArray(history) ? history : [])
    .filter((entry) => entry && Number.isFinite(entry.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);
  const byDay = new Map();
  for (const entry of sorted) byDay.set(dayNumber(entry.timestamp), entry);
  return [...byDay.values()];
}

function isConsecutiveDays(entries) {
  return entries.every(
    (entry, index) =>
      index === 0 ||
      dayNumber(entry.timestamp) - dayNumber(entries[index - 1].timestamp) === 1,
  );
}

// Conserva las últimas entradas y una de cada dos de las anteriores (empezando por la más reciente).
function thinOlderEntries(entries) {
  const older = entries.slice(0, -RECENT_DAILY_ENTRIES);
  const recent = entries.slice(-RECENT_DAILY_ENTRIES);
  const kept = older.filter((_, index) => (older.length - 1 - index) % 2 === 0);
  return [...kept, ...recent];
}

// Últimas 23 semanas: una entrada por semana. Más antiguas: una por mes (máximo 22 meses).
function bucketOlderEntries(entries) {
  const recent = entries.slice(-RECENT_DAILY_ENTRIES);
  const older = entries.slice(0, -RECENT_DAILY_ENTRIES);
  const currentWeek = weekNumber(entries[entries.length - 1].timestamp);

  const weekly = new Map();
  const monthly = new Map();
  for (const entry of older) {
    const week = weekNumber(entry.timestamp);
    if (week > currentWeek - WEEKLY_SLOTS) weekly.set(week, entry);
    else monthly.set(monthNumber(entry.timestamp), entry);
  }

  return [
    ...[...monthly.entries()]
      .sort((a, b) => a[0] - b[0])
      .slice(-MONTHLY_SLOTS)
      .map(([, entry]) => entry),
    ...weekly.values(),
    ...recent,
  ].sort((a, b) => a.timestamp - b.timestamp);
}

function compactHistory(history) {
  let entries = normalizeHistory(history);
  if (entries.length >= FIRST_THINNING_AT && isConsecutiveDays(entries)) {
    entries = thinOlderEntries(entries);
  }
  if (entries.length > MAX_ENTRIES) entries = bucketOlderEntries(entries);
  return entries;
}

// Añade el precio de hoy (reemplaza el del mismo día UTC) y compacta.
function appendPrice(history, entry) {
  return compactHistory([...normalizeHistory(history), entry]);
}

function mergeHistories(...histories) {
  return compactHistory(histories.flatMap((history) => normalizeHistory(history)));
}

function hasEntryOnDay(history, timestamp) {
  const latest = normalizeHistory(history).at(-1);
  return Boolean(latest) && dayNumber(latest.timestamp) === dayNumber(timestamp);
}

function priceEntryFromScryfall(card, timestamp = Date.now()) {
  const toNumber = (value) => {
    const parsed = value ? Number.parseFloat(value) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : null;
  };
  const prices = card?.prices ?? {};
  const entry = {
    timestamp,
    priceUsd: toNumber(prices.usd),
    priceEur: toNumber(prices.eur),
    priceUsdFoil: toNumber(prices.usd_foil),
    priceEurFoil: toNumber(prices.eur_foil),
    priceUsdEtched: toNumber(prices.usd_etched),
  };
  const hasPrice = [
    entry.priceUsd,
    entry.priceEur,
    entry.priceUsdFoil,
    entry.priceEurFoil,
    entry.priceUsdEtched,
  ].some((value) => value !== null);
  return hasPrice ? entry : null;
}

module.exports = {
  MAX_ENTRIES,
  appendPrice,
  canonicalPriceKey,
  collectPrintingKeys,
  compactHistory,
  hasEntryOnDay,
  mergeHistories,
  priceEntryFromScryfall,
  printingKeyFromScryfallCard,
  scryfallIdentifier,
};
