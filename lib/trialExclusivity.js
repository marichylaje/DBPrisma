const { logIapEvent } = require('./iapLogger');

function isSubscriptionActive(entitlement, now = Date.now()) {
  return !!(entitlement?.subActive && entitlement.subExpiry && entitlement.subExpiry.getTime() > now);
}

// Trial y suscripción son mutuamente excluyentes: al pasar a pago se cierra el trial vigente.
// Se conserva trialGranted=true para que no pueda volver a iniciarse otro trial.
// Si la cuenta usa un trial compartido (sharedTrialKey), se cierra la concesión canónica.
async function endTrialForPaidUser(client, userKey, now = new Date()) {
  const ent = await client.userEntitlement.findUnique({
    where: { userKey },
    select: { trialGranted: true, sharedTrialKey: true },
  });
  if (!ent?.trialGranted) return false;
  const { count } = await client.userEntitlement.updateMany({
    where: { userKey: ent.sharedTrialKey ?? userKey, trialGranted: true, trialExpiry: { gt: now } },
    data: { trialExpiry: now },
  });
  return count > 0;
}

// Variante para flujos de pago/webhooks: nunca debe romper la verificación de la compra
// (resolveDeviceTrial ya ignora el trial mientras haya suscripción activa).
async function endTrialForPaidUserSafe(client, userKey) {
  try {
    return await endTrialForPaidUser(client, userKey);
  } catch (e) {
    logIapEvent({ level: 'warn', source: 'trial', event: 'end_trial_failed', userKey, error: String((e && e.message) || e) });
    return false;
  }
}

module.exports = { isSubscriptionActive, endTrialForPaidUser, endTrialForPaidUserSafe };
