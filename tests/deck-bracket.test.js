process.env.APP_JWT_SECRET = 'test-jwt-secret-test-jwt-secret-1234567890';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Prisma } = require('@prisma/client');

const root = path.resolve(__dirname, '..');
let state;

function matches(row, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'userKey_deckName') return row.userKey === value.userKey && row.deckName === value.deckName;
    if (value && typeof value === 'object' && 'in' in value) return value.in.includes(row[key]);
    if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not;
    return row[key] === value;
  });
}

function model(name) {
  const rows = () => state[name];
  const find = (where) => [...rows().values()].find((row) => matches(row, where));
  return {
    async findMany({ where } = {}) {
      return [...rows().values()].filter((row) => matches(row, where)).map((row) => ({ ...row }));
    },
    async findUnique({ where }) { const row = find(where); return row ? { ...row } : null; },
    async findFirst(args) { return this.findUnique(args); },
    async create({ data }) {
      const row = { id: `${name}_${rows().size + 1}`, updatedAt: new Date(), ...data };
      rows().set(row.id, row);
      return { ...row };
    },
    async update({ where, data }) {
      const row = find(where);
      const updated = { ...row, ...data };
      rows().set(row.id, updated);
      return { ...updated };
    },
    async deleteMany() { return { count: 0 }; },
  };
}

const prisma = new Proxy({}, {
  get(_target, name) {
    if (name === '$transaction') return (work) => work(prisma);
    return model(name);
  },
});

function stub(rel, exports) {
  const filename = require.resolve(path.join(root, rel));
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
stub('lib/prisma.js', { prisma });
stub('lib/rateLimit.js', { checkWriteRateLimit: async () => true });
const auth = require('../lib/auth');
const token = auth.issueUserToken({ id: 'account', nickname: 'test', role: 'player' });

async function run(route, body) {
  const res = {
    statusCode: 200, headers: {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    setHeader(key, value) { this.headers[key] = value; },
    end() { return this; },
  };
  await require(path.join(root, 'api', route + '.js'))({
    method: 'POST', body, query: {}, headers: { authorization: `Bearer ${token}` },
  }, res);
  return res;
}
const payload = (extra = {}) => ({
  deckName: 'Bracket Deck', commander: { name: 'Test Commander', id: 'commander' }, cards: [], ...extra,
});
const stored = () => [...state.userDeck.values()].find((d) => d.deckName === 'Bracket Deck');

const bracket = {
  bracketRating: 3.5,
  officialBracket: 3,
  bracketData: { pillars: { speed: 2 }, reasons: ['tutors'], cardsSignature: 'abc' },
  bracketUpdatedAt: '2026-12-17T10:00:00.000Z',
};

test.beforeEach(() => {
  state = Object.fromEntries(['userDeck', 'cloudDeck', 'userEntitlement', 'user'].map((n) => [n, new Map()]));
  state.user.set('account', { id: 'account', nickname: 'test' });
});

test('save persists valid bracket fields', async () => {
  const res = await run('decks/save', payload(bracket));
  assert.equal(res.statusCode, 200);
  const deck = stored();
  assert.equal(deck.bracketRating, 3.5);
  assert.equal(deck.officialBracket, 3);
  assert.deepEqual(deck.bracketData, bracket.bracketData);
  assert.ok(deck.bracketUpdatedAt instanceof Date);
  assert.equal(deck.bracketUpdatedAt.toISOString(), bracket.bracketUpdatedAt);
});

test('save rejects invalid bracket values', async () => {
  const invalid = [
    { bracketRating: 2.3 },
    { bracketRating: 6 },
    { bracketRating: 0.5 },
    { officialBracket: 0 },
    { officialBracket: 6 },
    { officialBracket: 2.5 },
    { bracketData: [1, 2] },
    { bracketData: 'text' },
    { bracketData: { big: 'x'.repeat(17_000) } },
    { bracketUpdatedAt: 'yesterday' },
  ];
  for (const extra of invalid) {
    const res = await run('decks/save', payload(extra));
    assert.equal(res.statusCode, 400, JSON.stringify(extra).slice(0, 60));
  }
  assert.equal(state.userDeck.size, 0);
  for (const bracketRating of [1, 1.5, 4.5, 5]) {
    assert.equal((await run('decks/save', payload({ bracketRating }))).statusCode, 200);
  }
});

test('omitted bracket fields keep existing values on update', async () => {
  await run('decks/save', payload(bracket));
  const res = await run('decks/save', payload({ deckDescription: 'edited' }));
  assert.equal(res.statusCode, 200);
  const deck = stored();
  assert.equal(deck.deckDescription, 'edited');
  assert.equal(deck.bracketRating, 3.5);
  assert.equal(deck.officialBracket, 3);
  assert.deepEqual(deck.bracketData, bracket.bracketData);
  assert.equal(deck.bracketUpdatedAt.toISOString(), bracket.bracketUpdatedAt);
});

test('explicit null clears bracket fields', async () => {
  await run('decks/save', payload(bracket));
  const res = await run('decks/save', payload({
    bracketRating: null, officialBracket: null, bracketData: null, bracketUpdatedAt: null,
  }));
  assert.equal(res.statusCode, 200);
  const deck = stored();
  assert.equal(deck.bracketRating, null);
  assert.equal(deck.officialBracket, null);
  assert.equal(deck.bracketData, Prisma.DbNull);
  assert.equal(deck.bracketUpdatedAt, null);
});

test('sync-batch persists bracket fields and rejects invalid items', async () => {
  const res = await run('decks/sync-batch', {
    decks: [payload(bracket), payload({ deckName: 'Bad', bracketRating: 2.3 })],
  });
  assert.equal(res.statusCode, 200);
  const [ok, bad] = res.body.results;
  assert.deepEqual(ok, { deckName: 'Bracket Deck', ok: true });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'invalid');
  assert.equal(bad.issues[0].path, 'bracketRating');
  const deck = stored();
  assert.equal(deck.bracketRating, 3.5);
  assert.equal(deck.officialBracket, 3);
  assert.deepEqual(deck.bracketData, bracket.bracketData);
  assert.equal(state.userDeck.size, 1);
});
