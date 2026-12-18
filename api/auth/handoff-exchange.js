const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { issueUserToken } = require('../../lib/auth');
const { getJsonBody } = require('../../lib/requestBody');
const { checkRateLimitTiers } = require('../../lib/rateLimit');
const { parseOrReject, z } = require('../../lib/validate');
const { sendServerError } = require('../../lib/httpError');
const { WEB_HANDOFF_CODE_PATTERN, hashHandoffCode } = require('../../lib/webHandoff');

const exchangePayload = z.object({
  code: z.string().trim().regex(WEB_HANDOFF_CODE_PATTERN),
});

/**
 * POST /api/auth/handoff-exchange
 * Canjea (una sola vez) el codigo generado en la app por una sesion de cuenta para la web.
 * El codigo solo se acepta en el body, nunca en query.
 */
module.exports = async (req, res) => {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleCorsPreflight(req, res)) return;

  try {
    if (req.method !== 'POST') return res.status(405).end();

    const allowed = await checkRateLimitTiers(
      req,
      res,
      'auth-handoff-exchange',
      [
        { id: 'burst', limit: 5, windowSeconds: 10 },
        { id: 'sustained', limit: 20, windowSeconds: 600 },
      ],
      { failClosed: true },
    );
    if (!allowed) return;

    let body;
    try {
      body = getJsonBody(req);
    } catch {
      return res.status(400).json({ error: 'invalid_json' });
    }
    const payload = parseOrReject(res, exchangePayload, body);
    if (!payload) return;

    const codeHash = hashHandoffCode(payload.code);
    const user = await prisma.$transaction(async (tx) => {
      // El UPDATE condicional es atomico: solo un canje concurrente puede ver count === 1.
      const claimed = await tx.webHandoffCode.updateMany({
        where: { codeHash, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      const row = await tx.webHandoffCode.findUnique({ where: { codeHash }, select: { userId: true } });
      if (!row) return null;
      return tx.user.findUnique({
        where: { id: row.userId },
        select: {
          id: true,
          nickname: true,
          email: true,
          role: true,
          xp: true,
          level: true,
          emailVerifiedAt: true,
          createdAt: true,
        },
      });
    });

    if (!user) return res.status(401).json({ error: 'invalid_or_expired_code' });

    const { emailVerifiedAt, ...profile } = user;
    const emailVerified = Boolean(emailVerifiedAt);
    const safeUser = { ...profile, emailVerified };
    const token = issueUserToken(safeUser);
    return res.status(200).json({ ok: true, userId: user.id, user: safeUser, token, emailVerified });
  } catch (error) {
    return sendServerError(res, '/api/auth/handoff-exchange', error);
  }
};
