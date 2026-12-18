process.env.APP_JWT_SECRET = 'test-jwt-secret-test-jwt-secret-1234567890';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');

const { endTrialForPaidUser, isSubscriptionActive } = require('../lib/trialExclusivity');

const future = () => new Date(Date.now() + 5 * 86400000);

function fakeClient(rows) {
  return {
    userEntitlement: {
      findUnique: async ({ where }) => rows.get(where.userKey) ?? null,
      updateMany: async ({ where, data }) => {
        const row = rows.get(where.userKey);
        const match = row && row.trialGranted && row.trialExpiry && row.trialExpiry > where.trialExpiry.gt;
        if (match) Object.assign(row, data);
        return { count: match ? 1 : 0 };
      },
    },
  };
}

test('closes an active own trial and keeps trialGranted', async () => {
  const rows = new Map([['u1', { trialGranted: true, sharedTrialKey: null, trialExpiry: future() }]]);
  assert.equal(await endTrialForPaidUser(fakeClient(rows), 'u1'), true);
  assert.equal(rows.get('u1').trialGranted, true);
  assert.ok(rows.get('u1').trialExpiry.getTime() <= Date.now());
});

test('closes the canonical shared grant when the account uses a shared trial', async () => {
  const rows = new Map([
    ['u1', { trialGranted: true, sharedTrialKey: 'owner' }],
    ['owner', { trialGranted: true, sharedTrialKey: null, trialExpiry: future() }],
  ]);
  assert.equal(await endTrialForPaidUser(fakeClient(rows), 'u1'), true);
  assert.ok(rows.get('owner').trialExpiry.getTime() <= Date.now());
});

test('does nothing without an active trial', async () => {
  const rows = new Map([
    ['none', { trialGranted: false, sharedTrialKey: null, trialExpiry: null }],
    ['old', { trialGranted: true, sharedTrialKey: null, trialExpiry: new Date(Date.now() - 1000) }],
  ]);
  const client = fakeClient(rows);
  assert.equal(await endTrialForPaidUser(client, 'none'), false);
  assert.equal(await endTrialForPaidUser(client, 'old'), false);
  assert.equal(await endTrialForPaidUser(client, 'missing'), false);
});

test('isSubscriptionActive requires subActive and a future expiry', () => {
  assert.equal(isSubscriptionActive({ subActive: true, subExpiry: future() }), true);
  assert.equal(isSubscriptionActive({ subActive: true, subExpiry: new Date(0) }), false);
  assert.equal(isSubscriptionActive({ subActive: false, subExpiry: future() }), false);
  assert.equal(isSubscriptionActive(null), false);
});
