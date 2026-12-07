const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { requireOwner } = require('../../lib/auth');
const { getJsonBody } = require('../../lib/requestBody');
const { resolveOwnerRecord } = require('../../lib/userLookup');
const { checkWriteRateLimit } = require('../../lib/rateLimit');
const { parseOrReject, userDeckSavePayload } = require('../../lib/validate');
const { sendServerError } = require('../../lib/httpError');
const { sendDeckQuotaError } = require('../../lib/deckQuota');
const { saveUserDeck } = require('../../lib/userDeckSave');

module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  try {
    if (req.method !== 'POST') return res.status(405).end();

    const auth = requireOwner(req, res);
    if (!auth) return;
    if (!(await checkWriteRateLimit(req, res, 'decks-save'))) return;

    let body;
    try {
      body = getJsonBody(req);
    } catch (error) {
      return res.status(400).json({ error: 'invalid_json', message: 'Request body must be valid JSON' });
    }

    const payload = parseOrReject(res, userDeckSavePayload, body);
    if (!payload) return;

    // El dueño sale del JWT; nunca del body.
    const owner = await resolveOwnerRecord(auth);
    const saved = await saveUserDeck(owner, payload);
    if (!saved) return res.status(404).json({ error: 'not_found' });
    res.status(200).json({ ok: true, deck: saved });
  } catch (e) {
    if (sendDeckQuotaError(res, e)) return;
    sendServerError(res, '/api/decks/save', e);
  }
};
