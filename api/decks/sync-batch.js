const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { requireOwner } = require('../../lib/auth');
const { getJsonBody } = require('../../lib/requestBody');
const { resolveOwnerRecord } = require('../../lib/userLookup');
const { checkWriteRateLimit } = require('../../lib/rateLimit');
const { userDeckSavePayload } = require('../../lib/validate');
const { sendServerError } = require('../../lib/httpError');
const { DeckQuotaError } = require('../../lib/deckQuota');
const { saveUserDeck } = require('../../lib/userDeckSave');

const MAX_DECKS_PER_REQUEST = 10;
const MAX_DELETED_NAMES = 100;
const MAX_DECK_NAME_LENGTH = 120;

function rawDeckName(item) {
  return item && typeof item.deckName === 'string' ? item.deckName.trim() : '';
}

async function saveOne(owner, item) {
  const parsed = userDeckSavePayload.safeParse(item);
  if (!parsed.success) {
    return {
      deckName: rawDeckName(item),
      ok: false,
      error: 'invalid',
      issues: parsed.error.issues
        .slice(0, 5)
        .map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  const payload = parsed.data;
  try {
    const saved = await saveUserDeck(owner, payload);
    if (!saved) {
      return {
        deckName: payload.deckName,
        ok: false,
        error: 'invalid',
        issues: [{ path: 'deckId', message: 'not_found' }],
      };
    }
    return { deckName: payload.deckName, ok: true };
  } catch (e) {
    if (e instanceof DeckQuotaError) {
      return { deckName: payload.deckName, ok: false, error: 'deck_limit', limit: e.quota.limit };
    }
    console.error('❌ /api/decks/sync-batch deck failed', e);
    return { deckName: payload.deckName, ok: false, error: 'server' };
  }
}

module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  try {
    if (req.method !== 'POST') return res.status(405).end();

    const auth = requireOwner(req, res);
    if (!auth) return;
    if (!(await checkWriteRateLimit(req, res, 'decks-sync-batch'))) return;

    let body;
    try {
      body = getJsonBody(req);
    } catch (error) {
      return res.status(400).json({ error: 'invalid_json', message: 'Request body must be valid JSON' });
    }

    const decks = body?.decks ?? [];
    const deletedDeckNames = body?.deletedDeckNames ?? [];
    if (!Array.isArray(decks) || !Array.isArray(deletedDeckNames)) {
      return res.status(400).json({
        error: 'invalid_payload',
        message: 'decks and deletedDeckNames must be arrays',
      });
    }
    if (decks.length > MAX_DECKS_PER_REQUEST) {
      return res.status(400).json({
        error: 'too_many_decks',
        message: `A batch accepts at most ${MAX_DECKS_PER_REQUEST} decks`,
        limit: MAX_DECKS_PER_REQUEST,
      });
    }
    if (deletedDeckNames.length > MAX_DELETED_NAMES) {
      return res.status(400).json({
        error: 'too_many_deleted_deck_names',
        message: `A batch accepts at most ${MAX_DELETED_NAMES} deletedDeckNames`,
        limit: MAX_DELETED_NAMES,
      });
    }

    // El dueño sale del JWT; nunca del body.
    const owner = await resolveOwnerRecord(auth);

    // Las bajas van primero para liberar plazas de cuota antes de guardar.
    const deleted = [];
    const names = [...new Set(
      deletedDeckNames
        .filter((name) => typeof name === 'string')
        .map((name) => name.trim())
        .filter((name) => name.length > 0 && name.length <= MAX_DECK_NAME_LENGTH),
    )];
    for (const deckName of names) {
      try {
        await prisma.userDeck.deleteMany({ where: { deckName, userKey: owner.userKey } });
        deleted.push(deckName);
      } catch (e) {
        console.error('❌ /api/decks/sync-batch delete failed', e);
      }
    }

    const results = [];
    for (const item of decks) {
      results.push(await saveOne(owner, item));
    }

    res.status(200).json({ ok: true, results, deleted });
  } catch (e) {
    sendServerError(res, '/api/decks/sync-batch', e);
  }
};
