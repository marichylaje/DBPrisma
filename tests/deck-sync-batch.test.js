process.env.APP_JWT_SECRET = 'test-jwt-secret-test-jwt-secret-1234567890';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
let state;
let rateLimitCalls;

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
    async findMany({ where, orderBy, cursor, skip = 0, take } = {}) {
      let list = [...rows().values()].filter((row) => matches(row, where));
      if (orderBy) {
        const order = Array.isArray(orderBy) ? orderBy : [orderBy];
        list.sort((a, b) => {
          for (const spec of order) {
            const [key, dir] = Object.entries(spec)[0];
            if (a[key] === b[key]) continue;
            return (a[key] < b[key] ? -1 : 1) * (dir === 'desc' ? -1 : 1);
          }
          return 0;
        });
      }
      if (cursor) {
        const at = list.findIndex((row) => row.id === cursor.id);
        list = at < 0 ? [] : list.slice(at);
      }
      list = list.slice(skip);
      return (take ? list.slice(0, take) : list).map((row) => ({ ...row }));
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
    async deleteMany({ where }) {
      let count = 0;
      for (const [id, row] of rows()) {
        if (matches(row, where)) { rows().delete(id); count += 1; }
      }
      return { count };
    },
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
stub('lib/rateLimit.js', { checkWriteRateLimit: async () => { rateLimitCalls += 1; return true; } });
const auth = require('../lib/auth');
const token = auth.issueUserToken({ id: 'account', nickname: 'test', role: 'player' });

async function run(route, body, { method = 'POST', query = {} } = {}) {
  const res = {
    statusCode: 200, headers: {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    setHeader(key, value) { this.headers[key] = value; },
    end() { return this; },
  };
  await require(path.join(root, 'api', route + '.js'))({
    method, body, query, headers: { authorization: `Bearer ${token}` },
  }, res);
  return res;
}
const payload = (deckName, extra = {}) => ({
  deckName, commander: { name: 'Test Commander', id: 'commander' }, cards: [], ...extra,
});
function seed(count, userKey = 'account', offset = 0) {
  for (let i = 1; i <= count; i++) {
    const id = `seed_${userKey}_${state.userDeck.size + 1}`;
    state.userDeck.set(id, {
      id, userKey, deckName: `Deck ${i + offset}`, nickname: 'test', cards: [], sideboard: [],
      commanderName: 'Cmd', updatedAt: new Date(2026, 0, 1, 0, 0, i + offset),
    });
  }
}
const names = () => [...state.userDeck.values()].filter((d) => d.userKey === 'account').map((d) => d.deckName);

test.beforeEach(() => {
  state = Object.fromEntries(['userDeck', 'cloudDeck', 'userEntitlement', 'user'].map((n) => [n, new Map()]));
  state.user.set('account', { id: 'account', nickname: 'test' });
  rateLimitCalls = 0;
});

test('sync-batch isolates invalid and over-quota decks and checks rate limit once', async () => {
  seed(19);
  const res = await run('decks/sync-batch', {
    decks: [payload('Fits'), { deckName: '' }, payload('Over quota'), payload('Deck 1', { deckDescription: 'edited' })],
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  const [fits, bad, over, edit] = res.body.results;
  assert.deepEqual(fits, { deckName: 'Fits', ok: true });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'invalid');
  assert.ok(bad.issues.length > 0);
  assert.deepEqual(over, { deckName: 'Over quota', ok: false, error: 'deck_limit', limit: 20 });
  assert.deepEqual(edit, { deckName: 'Deck 1', ok: true });
  assert.equal(names().length, 20);
  assert.ok(names().includes('Fits') && !names().includes('Over quota'));
  assert.equal(rateLimitCalls, 1);
});

test('sync-batch enforces request limits', async () => {
  const tooMany = await run('decks/sync-batch', { decks: Array.from({ length: 11 }, (_, i) => payload(`D${i}`)) });
  assert.equal(tooMany.statusCode, 400);
  assert.equal(tooMany.body.error, 'too_many_decks');
  const tooManyNames = await run('decks/sync-batch', {
    deletedDeckNames: Array.from({ length: 101 }, (_, i) => `D${i}`),
  });
  assert.equal(tooManyNames.statusCode, 400);
  assert.equal(tooManyNames.body.error, 'too_many_deleted_deck_names');
  const exact = await run('decks/sync-batch', { decks: Array.from({ length: 10 }, (_, i) => payload(`D${i}`)) });
  assert.equal(exact.statusCode, 200);
  assert.equal(exact.body.results.length, 10);
  assert.equal(state.userDeck.size, 10);
});

test('sync-batch deletes only own decks idempotently and frees quota for the same batch', async () => {
  seed(20); seed(1, 'victim');
  const res = await run('decks/sync-batch', {
    decks: [payload('Replacement')],
    deletedDeckNames: ['Deck 1', 'Never existed', 'Deck 1'],
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.deleted, ['Deck 1', 'Never existed']);
  assert.deepEqual(res.body.results, [{ deckName: 'Replacement', ok: true }]);
  assert.equal(names().length, 20);
  assert.equal([...state.userDeck.values()].filter((d) => d.userKey === 'victim').length, 1);
});

test('list without limit keeps the legacy shape, with limit paginates by cursor', async () => {
  seed(5);
  const legacy = await run('decks/list', undefined, { method: 'GET', query: { userKey: 'x' } });
  assert.deepEqual(Object.keys(legacy.body), ['decks']);
  assert.equal(legacy.body.decks.length, 5);

  const seen = [];
  let cursor;
  for (let page = 0; page < 3; page++) {
    const res = await run('decks/list', undefined, {
      method: 'GET', query: { userKey: 'x', limit: '2', ...(cursor ? { cursor } : {}) },
    });
    assert.equal(res.statusCode, 200);
    seen.push(...res.body.decks.map((d) => d.deckName));
    cursor = res.body.nextCursor;
    assert.equal(cursor === null, page === 2);
  }
  assert.deepEqual(seen, legacy.body.decks.map((d) => d.deckName));
  assert.deepEqual(seen, ['Deck 5', 'Deck 4', 'Deck 3', 'Deck 2', 'Deck 1']);

  for (const limit of ['0', '26', 'abc']) {
    const res = await run('decks/list', undefined, { method: 'GET', query: { userKey: 'x', limit } });
    assert.equal(res.statusCode, 400);
  }
});
