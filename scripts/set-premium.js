/**
 * Fuerza manualmente el estado de pago de un usuario (UserEntitlement) para probar la app
 * con hasActiveSubscription = true / false.
 *
 * Uso:
 *   node scripts/set-premium.js                       -> alterna (paid <-> free) el usuario por defecto
 *   node scripts/set-premium.js --paid                -> lo marca como de pago
 *   node scripts/set-premium.js --free                -> lo vuelve free
 *   node scripts/set-premium.js --user=auth_xxx       -> otro userKey
 *   node scripts/set-premium.js --dry-run             -> solo muestra el estado actual / el cambio
 *   (con npm: npm run set-premium -- --paid --user=auth_xxx)
 *
 * - Paid: subActive = true y subExpiry = 31-12-2099 (subPlatform/subProductId = "manual").
 *   Si el usuario tenía un trial activo, se cierra (trialExpiry = ahora): trial y pago son excluyentes.
 *   trialGranted se conserva, así que no se puede volver a iniciar otro trial.
 * - Free: subActive = false y subExpiry = null (no reactiva un trial ya cerrado).
 * - El cambio dura hasta que se vuelva a ejecutar el script o el usuario pague de verdad
 *   (api/iap/verify y los webhooks sobrescriben estos campos). El job de reconciliación
 *   ignora las filas "manual" porque no tienen token de Google ni transacción de Apple.
 * - Usa DIRECT_DATABASE_URL (o DATABASE_URL) del .env => ¡opera sobre la base de datos real!
 */
require('dotenv').config();

const DEFAULT_USER_KEY = 'auth_69b666943231724f374b1fdc';
const MANUAL_EXPIRY = new Date(Date.UTC(2099, 11, 31, 23, 59, 59, 999));
const MANUAL_MARK = 'manual';

const { prisma } = require('../lib/prisma');
const { isSubscriptionActive, endTrialForPaidUser } = require('../lib/trialExclusivity');

function parseArgs(argv) {
  const args = argv.slice(2);
  const userArg = args.find((a) => a.startsWith('--user='));
  const wantsPaid = args.includes('--paid');
  const wantsFree = args.includes('--free');
  if (wantsPaid && wantsFree) throw new Error('Usa solo uno de --paid o --free.');
  const userKey = (userArg ? userArg.slice('--user='.length) : DEFAULT_USER_KEY).trim();
  if (!userKey) throw new Error('userKey vacío.');
  return {
    userKey,
    mode: wantsPaid ? 'paid' : wantsFree ? 'free' : 'toggle',
    dryRun: args.includes('--dry-run'),
  };
}

function isPaid(ent) {
  return isSubscriptionActive(ent);
}

function describe(ent) {
  if (!ent) return 'sin fila UserEntitlement (free)';
  const trialActive = !!(ent.trialGranted && ent.trialExpiry && ent.trialExpiry.getTime() > Date.now());
  return `${isPaid(ent) ? 'PAID' : 'FREE'} (subActive=${ent.subActive}, subExpiry=${ent.subExpiry?.toISOString() ?? null}, subPlatform=${ent.subPlatform ?? null}, subStatus=${ent.subStatus ?? null}, trial=${ent.sharedTrialKey ? `compartido(${ent.sharedTrialKey})` : trialActive ? `activo hasta ${ent.trialExpiry.toISOString()}` : 'inactivo'})`;
}

async function main() {
  const { userKey, mode, dryRun } = parseArgs(process.argv);

  const user = await prisma.user.findUnique({ where: { id: userKey }, select: { id: true, nickname: true, email: true } });
  if (!user) throw new Error(`No existe un User con id "${userKey}".`);
  console.log(`Usuario: ${user.nickname} <${user.email ?? 'sin email'}> (${user.id})`);

  const before = await prisma.userEntitlement.findUnique({ where: { userKey } });
  console.log(`Antes:   ${describe(before)}`);

  const target = mode === 'toggle' ? (isPaid(before) ? 'free' : 'paid') : mode;
  console.log(`Destino: ${target.toUpperCase()}${mode === 'toggle' ? ' (alternado)' : ''}`);

  if (dryRun) {
    console.log('Dry-run: no se modificó nada.');
    return;
  }

  const data = target === 'paid'
    ? {
        subActive: true,
        subExpiry: MANUAL_EXPIRY,
        subPlatform: MANUAL_MARK,
        subProductId: MANUAL_MARK,
        subStatus: 'active',
        pendingAndroid: false,
        verifyError: null,
      }
    : {
        subActive: false,
        subExpiry: null,
        subStatus: 'manual_free',
        pendingAndroid: false,
        verifyError: null,
      };

  const upserted = await prisma.userEntitlement.upsert({
    where: { userKey },
    create: { userKey, nickname: user.nickname, ...data },
    update: data,
  });
  const trialEnded = target === 'paid' ? await endTrialForPaidUser(prisma, userKey) : false;
  if (trialEnded) console.log('Trial activo cerrado (trial y pago son excluyentes).');
  const after = await prisma.userEntitlement.findUnique({ where: { userKey } }) ?? upserted;
  console.log(`Después: ${describe(after)}`);
  console.log(`✅ ${userKey} ahora es ${target.toUpperCase()}.`);
}

main()
  .catch((e) => {
    console.error('❌', e.message || e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
