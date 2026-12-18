const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { requireOwner } = require('../../lib/auth');
const { checkRateLimit } = require('../../lib/rateLimit');
const { sendServerError } = require('../../lib/httpError');
const {
  WEB_HANDOFF_TTL_SECONDS,
  WEB_HANDOFF_URL,
  generateHandoffCode,
  hashHandoffCode,
} = require('../../lib/webHandoff');

/**
 * POST /api/auth/handoff-code
 * Crea un codigo de un solo uso (5 min) para abrir la web con la sesion de la cuenta.
 * El JWT nunca viaja en la URL: la web canjea el codigo en /api/auth/handoff-exchange.
 */
module.exports = async (req, res) => {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleCorsPreflight(req, res)) return;

  try {
    if (req.method !== 'POST') return res.status(405).end();

    const owner = requireOwner(req, res);
    if (!owner) return;
    if (owner.kind !== 'user') return res.status(403).json({ error: 'account_required' });

    const allowed =
      (await checkRateLimit(req, res, {
        name: 'auth-handoff-code-user',
        identity: owner.userId,
        limit: 5,
        windowSeconds: 600,
        failClosed: true,
      })) &&
      (await checkRateLimit(req, res, {
        name: 'auth-handoff-code-ip',
        limit: 20,
        windowSeconds: 600,
        failClosed: true,
      }));
    if (!allowed) return;

    const user = await prisma.user.findUnique({ where: { id: owner.userId }, select: { id: true } });
    if (!user) return res.status(401).json({ error: 'invalid_token' });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + WEB_HANDOFF_TTL_SECONDS * 1000);
    const code = generateHandoffCode();

    // Los codigos previos sin canjear dejan de ser validos: solo hay un enlace activo por cuenta.
    await prisma.webHandoffCode.deleteMany({ where: { userId: user.id } });
    await prisma.webHandoffCode.create({
      data: { codeHash: hashHandoffCode(code), userId: user.id, expiresAt },
    });

    return res.status(200).json({
      code,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds: WEB_HANDOFF_TTL_SECONDS,
      url: `${WEB_HANDOFF_URL}?code=${code}`,
    });
  } catch (error) {
    return sendServerError(res, '/api/auth/handoff-code', error);
  }
};
