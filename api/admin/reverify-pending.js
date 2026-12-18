const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { verifyAndroidSub } = require('../../lib/iap-google');
const { checkAdminSecret } = require('../../lib/auth');
const { endTrialForPaidUserSafe } = require('../../lib/trialExclusivity');

module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).end();
  // Solo server-to-server (ADMIN_SECRET / CRON_SECRET)
  if (!checkAdminSecret(req, res)) return;

  try {
    const pend = await prisma.userEntitlement.findMany({
      where: { pendingAndroid: true, androidPurchaseToken: { not: null } },
    });

    const results = [];
    for (const ent of pend) {
      try {
        const r = await verifyAndroidSub(ent.subProductId, ent.androidPurchaseToken);
        await prisma.userEntitlement.update({
          where: { userKey: ent.userKey },
          data: {
            subActive: r.active,
            subExpiry: r.expiryMs ? new Date(r.expiryMs) : null,
            pendingAndroid: false,
            lastVerifyAt: new Date(),
            verifyError: null,
          },
        });
        if (r.active) await endTrialForPaidUserSafe(prisma, ent.userKey);
        results.push({ userKey: ent.userKey, active: r.active, ok: true });
      } catch (e) {
        await prisma.userEntitlement.update({
          where: { userKey: ent.userKey },
          data: { lastVerifyAt: new Date(), verifyError: String(e) },
        });
        results.push({ userKey: ent.userKey, ok: false, error: true });
      }
    }

    res.json({ updated: results.length, results });
  } catch (e) {
    console.error('reverify-pending error', e);
    res.status(500).json({ error: 'reverify failed' });
  }
};
 
