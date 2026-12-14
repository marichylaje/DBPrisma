const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_ENTRIES,
  appendPrice,
  canonicalPriceKey,
  compactHistory,
} = require('../lib/priceHistory');

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1, 3);
const entryOnDay = (day) => ({ timestamp: START + day * DAY_MS, priceUsd: day, priceEur: day });

function simulate(days) {
  let history = [];
  for (let day = 0; day < days; day++) history = appendPrice(history, entryOnDay(day));
  return history;
}

test('canonicalPriceKey unifica las claves de colección de una misma impresión', () => {
  const expected = 'printing:cmm:2';
  assert.equal(canonicalPriceKey('Sol Ring|cmm|2'), expected);
  assert.equal(canonicalPriceKey('Sol Ring|CMM|2|abc-id|foil'), expected);
  assert.equal(canonicalPriceKey(expected), expected);
  assert.equal(canonicalPriceKey('Sol Ring'), null);
  assert.equal(canonicalPriceKey('Sol Ring [cmm]'), null);
});

test('hasta 29 días se guarda una entrada diaria sin recortar', () => {
  assert.equal(simulate(29).length, 29);
});

test('al llegar a 30 días se descarta una de cada dos y se conservan los 5 días más recientes', () => {
  const history = simulate(30);
  assert.equal(history.length, 18);
  assert.deepEqual(
    history.slice(-5).map((entry) => entry.priceUsd),
    [25, 26, 27, 28, 29],
  );
  assert.ok(history.length < 30);
});

test('el mismo día UTC reemplaza la entrada en vez de duplicarla', () => {
  const history = appendPrice([entryOnDay(0)], { ...entryOnDay(0), priceUsd: 99 });
  assert.equal(history.length, 1);
  assert.equal(history[0].priceUsd, 99);
});

test('tras años de datos nunca supera 50 entradas y conserva las 5 diarias más recientes', () => {
  const days = 365 * 3;
  const history = simulate(days);
  assert.ok(history.length <= MAX_ENTRIES);
  assert.deepEqual(
    history.slice(-5).map((entry) => entry.priceUsd),
    [days - 5, days - 4, days - 3, days - 2, days - 1],
  );
  const timestamps = history.map((entry) => entry.timestamp);
  assert.deepEqual(timestamps, [...timestamps].sort((a, b) => a - b));
  // Las entradas antiguas están espaciadas (semanas/meses), no son diarias.
  assert.ok(history[0].timestamp < history.at(-1).timestamp - 365 * DAY_MS);
});

test('compactHistory ignora entradas inválidas', () => {
  assert.deepEqual(compactHistory([null, { priceUsd: 1 }, entryOnDay(1)]), [entryOnDay(1)]);
});
