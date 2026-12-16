const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { checkRateLimitTiers } = require('../../lib/rateLimit');
const { sendServerError } = require('../../lib/httpError');
const { getJsonBody } = require('../../lib/requestBody');
const { canonicalPriceKey } = require('../../lib/priceHistory');

const MAX_KEYS = 50;

// Historial de precios de varias impresiones a la vez (resumen de la colección).
// Devuelve `histories[clave enviada] = historial` para que el cliente no tenga que canonizar.
module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  try {
    if (req.method !== 'POST') return res.status(405).end();

    const rateOk = await checkRateLimitTiers(req, res, 'prices-history-batch', [
      { id: 'burst', limit: 10, windowSeconds: 10 },
      { id: 'sustained', limit: 300, windowSeconds: 3600 },
    ]);
    if (!rateOk) return;

    let body;
    try {
      body = getJsonBody(req);
    } catch (error) {
      return res.status(400).json({ error: 'invalid_json', message: 'Request body must be valid JSON' });
    }

    const cardKeys = body?.cardKeys;
    if (
      !Array.isArray(cardKeys) ||
      cardKeys.length === 0 ||
      cardKeys.length > MAX_KEYS ||
      cardKeys.some((key) => typeof key !== 'string' || key.length === 0 || key.length > 200)
    ) {
      return res.status(400).json({ error: `cardKeys must be 1-${MAX_KEYS} strings` });
    }

    const canonicalByKey = new Map(cardKeys.map((key) => [key, canonicalPriceKey(key)]));
    const canonicalKeys = [...new Set([...canonicalByKey.values()].filter(Boolean))];

    const rows = canonicalKeys.length
      ? await prisma.cardPriceHistory.findMany({
          where: { cardKey: { in: canonicalKeys } },
          select: { cardKey: true, history: true },
        })
      : [];
    const historyByCanonical = new Map(
      rows.map((row) => [row.cardKey, Array.isArray(row.history) ? row.history : []]),
    );

    const histories = {};
    for (const [key, canonical] of canonicalByKey) {
      histories[key] = (canonical && historyByCanonical.get(canonical)) || [];
    }

    res.status(200).json({ ok: true, histories });
  } catch (e) {
    sendServerError(res, '/api/prices/history-batch', e);
  }
};
