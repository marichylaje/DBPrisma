const test = require('node:test');
const assert = require('node:assert/strict');

const { mergeCardCopies } = require('../lib/cardCopies');
const { collectionPayload, wishlistPayload } = require('../lib/validate');

test('mergeCardCopies conserva el mayor número de copias de cada carta', () => {
  const merged = mergeCardCopies(['A', 'A', 'B'], ['B', 'B', 'B', 'C']);
  assert.deepEqual(merged, ['A', 'A', 'B', 'B', 'B', 'C']);
});

test('mergeCardCopies no duplica copias al repetir la misma fusión', () => {
  const once = mergeCardCopies(['A', 'A'], ['A', 'A']);
  assert.deepEqual(mergeCardCopies(once, once), ['A', 'A']);
});

test('colección y wishlist aceptan copias repetidas de la misma carta', () => {
  const cards = Array.from({ length: 99 }, () => 'Sol Ring|cmd|1|id|nonfoil');
  assert.equal(collectionPayload.safeParse({ cards }).success, true);
  assert.equal(wishlistPayload.safeParse({ cards }).success, true);
});
