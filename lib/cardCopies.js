const MAX_MERGED_ENTRIES = 20_000;

function countCards(cards) {
  const counts = new Map();
  for (const card of cards) {
    if (typeof card !== 'string') continue;
    counts.set(card, (counts.get(card) || 0) + 1);
  }
  return counts;
}

/**
 * Las listas de cartas guardan una entrada repetida por cada copia. Al fusionar dos listas
 * se conserva el mayor número de copias de cada carta (no se suman, para que un reintento
 * de la migración no duplique las cantidades).
 */
function mergeCardCopies(first, second) {
  const firstCounts = countCards(first);
  const secondCounts = countCards(second);
  const merged = [];
  for (const key of new Set([...firstCounts.keys(), ...secondCounts.keys()])) {
    const copies = Math.max(firstCounts.get(key) || 0, secondCounts.get(key) || 0);
    for (let i = 0; i < copies; i++) merged.push(key);
  }
  return merged.slice(0, MAX_MERGED_ENTRIES);
}

module.exports = { mergeCardCopies };
