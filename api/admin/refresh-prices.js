const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { checkAdminSecret } = require('../../lib/auth');
const { sendServerError } = require('../../lib/httpError');
const { appendPrice, collectPrintingKeys, hasEntryOnDay } = require('../../lib/priceHistory');
const {
  SCRYFALL_BATCH_SIZE,
  chunk,
  fetchPriceEntries,
  migrateLegacyHistories,
} = require('../../lib/priceTracking');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Margen bajo el límite de la función serverless; lo que quede se hace en la siguiente llamada.
const TIME_BUDGET_MS = Number(process.env.PRICE_REFRESH_BUDGET_MS) || 45_000;

/**
 * Refresca el precio diario de cada impresión presente en alguna colección (una sola vez por
 * impresión, aunque la tengan varios usuarios). Si no termina dentro del presupuesto de tiempo
 * devuelve `remainingCount > 0` y hay que volver a llamarlo (el workflow de GitHub lo hace).
 */
module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  try {
    if (req.method !== 'POST') return res.status(405).end();
    if (!checkAdminSecret(req, res)) return;

    const startedAt = Date.now();
    const legacy = await migrateLegacyHistories();

    const collections = await prisma.userCollection.findMany({ select: { cards: true } });
    const activeKeys = new Set();
    for (const collection of collections) {
      collectPrintingKeys(collection.cards).forEach((key) => activeKeys.add(key));
    }
    const cardsArray = [...activeKeys];

    if (cardsArray.length === 0) {
      return res.status(200).json({
        ok: true,
        message: 'No cards in collections to update.',
        activeCount: 0,
        remainingCount: 0,
        legacy,
      });
    }

    const now = new Date();
    const historyMap = new Map();
    for (const keys of chunk(cardsArray, 1000)) {
      const rows = await prisma.cardPriceHistory.findMany({
        where: { cardKey: { in: keys } },
        select: { cardKey: true, history: true },
      });
      rows.forEach((row) => historyMap.set(row.cardKey, row.history));
      // Mientras alguien la tenga, la carta no se considera huérfana.
      await prisma.cardPriceHistory.updateMany({
        where: { cardKey: { in: keys } },
        data: { lastSeenAt: now },
      });
    }

    const cardsToRefresh = cardsArray.filter(
      (key) => !hasEntryOnDay(historyMap.get(key), now.getTime()),
    );
    const skippedCount = cardsArray.length - cardsToRefresh.length;

    let updatedCount = 0;
    let notFoundCount = 0;
    let processed = 0;

    for (const batchKeys of chunk(cardsToRefresh, SCRYFALL_BATCH_SIZE)) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) break;

      try {
        const entries = await fetchPriceEntries(batchKeys, { timestamp: now.getTime() });
        for (const key of batchKeys) {
          const entry = entries.get(key);
          if (!entry) {
            notFoundCount++;
            continue;
          }
          const history = appendPrice(historyMap.get(key), entry);
          historyMap.set(key, history);
          await prisma.cardPriceHistory.upsert({
            where: { cardKey: key },
            create: { cardKey: key, history, lastSeenAt: now },
            update: { history },
          });
          updatedCount++;
        }
        processed += batchKeys.length;
      } catch (err) {
        console.error('[PriceRefresh] Error procesando lote:', err);
      }

      // Respetar límites de Scryfall
      await sleep(150);
    }

    res.status(200).json({
      ok: true,
      message: `Precios actualizados. Registros insertados: ${updatedCount}`,
      activeCount: cardsArray.length,
      skippedCount,
      updatedCount,
      notFoundCount,
      remainingCount: Math.max(0, cardsToRefresh.length - processed),
      legacy,
    });
  } catch (e) {
    sendServerError(res, '/api/admin/refresh-prices', e);
  }
};
