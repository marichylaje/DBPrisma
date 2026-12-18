process.env.APP_JWT_SECRET = 'test-jwt-secret-test-jwt-secret-1234567890';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

const codes = new Map();
const users = new Map([
  ['u1', { id: 'u1', nickname: 'ana', email: 'a@example.test', role: 'player', xp: 1, level: 2, emailVerifiedAt: new Date(), createdAt: new Date() }],
]);
let rateAllowed = true;
let rateCalls = [];

const prismaStub = {
  user: { findUnique: async ({ where }) => users.get(where.id) || null },
  webHandoffCode: {
    deleteMany: async ({ where }) => {
      for (const [hash, row] of codes) if (row.userId === where.userId) codes.delete(hash);
      return { count: 0 };
    },
    create: async ({ data }) => { codes.set(data.codeHash, { ...data, usedAt: null }); return data; },
    updateMany: async ({ where, data }) => {
      const row = codes.get(where.codeHash);
      if (!row || row.usedAt !== null || !(row.expiresAt > where.expiresAt.gt)) return { count: 0 };
      row.usedAt = data.usedAt;
      return { count: 1 };
    },
    findUnique: async ({ where }) => codes.get(where.codeHash) || null,
  },
  $transaction: async (fn) => fn(prismaStub),
};

function stubModule(relPath, exports) {
  const filename = require.resolve(path.join(root, relPath));
  require.cache[filename] = { id: filename, filename, loaded: true, exports, children: [], paths: [] };
}

stubModule('lib/prisma.js', { prisma: prismaStub });
stubModule('lib/rateLimit.js', {
  checkRateLimit: async (_req, res, opts) => {
    rateCalls.push(opts);
    if (!rateAllowed) { res.status(429).json({ error: 'rate_limited' }); return false; }
    return true;
  },
  checkRateLimitTiers: async () => true,
  getClientIp: () => '1.2.3.4',
});

const auth = require(path.join(root, 'lib/auth.js'));
const { hashHandoffCode } = require(path.join(root, 'lib/webHandoff.js'));

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    end() { return this; },
  };
}

async function run(file, { method = 'POST', headers = {}, body } = {}) {
  const handler = require(path.join(root, file));
  const res = mockRes();
  await handler({ method, headers, body, query: {}, socket: {} }, res);
  return res;
}

const userToken = auth.issueUserToken({ id: 'u1', role: 'player', nickname: 'ana' });
const bearer = (token) => ({ authorization: `Bearer ${token}` });

test.beforeEach(() => { codes.clear(); rateAllowed = true; rateCalls = []; });

test('handoff-code: exige token y rechaza tokens de dispositivo con account_required', async () => {
  assert.equal((await run('api/auth/handoff-code.js')).statusCode, 401);
  const device = auth.issueDeviceToken('dev_AAAA');
  const res = await run('api/auth/handoff-code.js', { headers: bearer(device) });
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.body, { error: 'account_required' });
  assert.equal(codes.size, 0);
});

test('handoff-code: guarda solo el hash, TTL de 5 min, no-store y rate limit por usuario', async () => {
  const res = await run('api/auth/handoff-code.js', { headers: bearer(userToken) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.body.ttlSeconds, 300);
  assert.equal(res.body.url, `https://www.mtgdeckbuilder.cards/auth/handoff?code=${res.body.code}`);
  assert.ok(!codes.has(res.body.code));
  const stored = codes.get(hashHandoffCode(res.body.code));
  assert.equal(stored.userId, 'u1');
  assert.ok(Math.abs(stored.expiresAt.getTime() - Date.now() - 300_000) < 5_000);
  assert.ok(rateCalls.some((c) => c.identity === 'u1' && c.limit === 5 && c.windowSeconds === 600));

  rateAllowed = false;
  assert.equal((await run('api/auth/handoff-code.js', { headers: bearer(userToken) })).statusCode, 429);
});

test('handoff-exchange: canjea una sola vez y emite sesion de usuario', async () => {
  const { body: created } = await run('api/auth/handoff-code.js', { headers: bearer(userToken) });
  const first = await run('api/auth/handoff-exchange.js', { body: { code: created.code } });
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['Cache-Control'], 'no-store');
  assert.equal(first.body.user.id, 'u1');
  assert.equal(first.body.emailVerified, true);
  assert.equal(auth.decodeVerifiedToken(first.body.token).kind, 'user');

  const second = await run('api/auth/handoff-exchange.js', { body: { code: created.code } });
  assert.equal(second.statusCode, 401);
  assert.equal(second.body.error, 'invalid_or_expired_code');
});

test('handoff-exchange: codigos expirados o desconocidos fallan; formato invalido -> 400', async () => {
  const { body: created } = await run('api/auth/handoff-code.js', { headers: bearer(userToken) });
  codes.get(hashHandoffCode(created.code)).expiresAt = new Date(Date.now() - 1000);
  const expired = await run('api/auth/handoff-exchange.js', { body: { code: created.code } });
  assert.equal(expired.statusCode, 401);
  assert.equal(expired.body.error, 'invalid_or_expired_code');

  const unknown = await run('api/auth/handoff-exchange.js', { body: { code: 'a'.repeat(32) } });
  assert.equal(unknown.statusCode, 401);
  const invalid = await run('api/auth/handoff-exchange.js', { body: { code: 'x' } });
  assert.equal(invalid.statusCode, 400);
});
