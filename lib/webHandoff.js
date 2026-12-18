const crypto = require('crypto');

const WEB_HANDOFF_TTL_SECONDS = 300;
const WEB_HANDOFF_URL = 'https://www.mtgdeckbuilder.cards/auth/handoff';
const WEB_HANDOFF_CODE_PATTERN = /^[A-Za-z0-9_-]{32}$/;

function generateHandoffCode() {
  return crypto.randomBytes(24).toString('base64url');
}

// Solo se persiste el HMAC: una fuga de la DB no permite canjear codigos aun vigentes.
function hashHandoffCode(code) {
  const secret = process.env.APP_JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('auth_config_invalid: APP_JWT_SECRET debe tener al menos 32 caracteres');
  }
  return crypto.createHmac('sha256', secret).update(`web-handoff-v1:${code}`).digest('hex');
}

module.exports = {
  WEB_HANDOFF_CODE_PATTERN,
  WEB_HANDOFF_TTL_SECONDS,
  WEB_HANDOFF_URL,
  generateHandoffCode,
  hashHandoffCode,
};
