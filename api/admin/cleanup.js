const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { checkAdminSecret } = require('../../lib/auth');
const { sendServerError } = require('../../lib/httpError');
const { collectPrintingKeys } = require('../../lib/priceHistory');

const DAY_MS = 24 * 60 * 60 * 1000;
const PRICE_HISTORY_GRACE_DAYS = 30;

/**
 * Limpieza periódica (Vercel Cron, GET con `Authorization: Bearer <CRON_SECRET>`).
 * Evita el crecimiento indefinido de tablas efímeras / de telemetría.
 */
module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).end();
  if (!checkAdminSecret(req, res)) return;

  try {
    const now = Date.now();
    const activeCollections = await prisma.userCollection.findMany({
      select: { cards: true },
    });
    const activeCardKeys = new Set();
    for (const collection of activeCollections) {
      collectPrintingKeys(collection.cards).forEach((key) => activeCardKeys.add(key));
    }

    // Una carta solo se borra si ninguna colección la ha contenido durante el periodo de gracia
    // (cerrar sesión o borrar una cuenta no pierde el historial compartido).
    const stalePriceHistoryBefore = new Date(
      now - PRICE_HISTORY_GRACE_DAYS * DAY_MS,
    );
    const stalePriceHistory = await prisma.cardPriceHistory.findMany({
      where: { lastSeenAt: { lt: stalePriceHistoryBefore } },
      select: { cardKey: true },
    });
    const inactivePriceKeys = stalePriceHistory
      .map((record) => record.cardKey)
      .filter((cardKey) => !activeCardKeys.has(cardKey));

    const [
      rateLimit,
      analytics,
      sharedDecks,
      iapTracking,
      authEmailChallenges,
      webHandoffCodes,
    ] = await Promise.all([
      prisma.rateLimitHit.deleteMany({ where: { windowStart: { lt: new Date(now - 2 * DAY_MS) } } }),
      prisma.analyticsEvent.deleteMany({ where: { occurredAt: { lt: new Date(now - 90 * DAY_MS) } } }),
      prisma.sharedDeck.deleteMany({ where: { createdAt: { lt: new Date(now - 3 * DAY_MS) } } }),
      prisma.iapTrackingEvent.deleteMany({ where: { occurredAt: { lt: new Date(now - 180 * DAY_MS) } } }),
      prisma.authEmailChallenge.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
      prisma.webHandoffCode.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
    ]);
    let deletedPriceHistory = 0;
    for (let i = 0; i < inactivePriceKeys.length; i += 500) {
      const deleted = await prisma.cardPriceHistory.deleteMany({
        where: { cardKey: { in: inactivePriceKeys.slice(i, i + 500) } },
      });
      deletedPriceHistory += deleted.count;
    }

    res.json({
      ok: true,
      deleted: {
        rateLimitHit: rateLimit.count,
        analyticsEvent: analytics.count,
        sharedDeck: sharedDecks.count,
        iapTrackingEvent: iapTracking.count,
        authEmailChallenge: authEmailChallenges.count,
        webHandoffCode: webHandoffCodes.count,
        cardPriceHistory: deletedPriceHistory,
      },
      activePriceCardKeys: activeCardKeys.size,
    });
  } catch (e) {
    sendServerError(res, '/api/admin/cleanup', e);
  }
};
