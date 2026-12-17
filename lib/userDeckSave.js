const { Prisma } = require('@prisma/client');
const { serializable } = require('./transaction');
const { enforceDeckQuota } = require('./deckQuota');

function buildUserDeckData(payload, owner) {
  const {
    deckName,
    deckDescription = null,
    instagram = null,
    commander,
    commanderName: cName,
    commanderId: cId,
    partner,
    partnerName: pName,
    partnerId: pId,
    cards,
    sideboard,
    deckData,
    deckFormat,
    bracketRating,
    officialBracket,
    bracketData,
    bracketUpdatedAt,
  } = payload;

  const finalCommanderName = commander?.name || cName;
  const finalCommanderId = commander?.id || cId || null;
  const finalPartnerName = partner?.name || pName || null;
  const finalPartnerId = partner?.id || pId || null;
  const normalizedSideboard = Array.isArray(sideboard) ? sideboard : [];
  const deckDataPayload =
    deckData && typeof deckData === 'object'
      ? deckData
      : {
          cards,
          commander: finalCommanderName
            ? { id: finalCommanderId, name: finalCommanderName }
            : null,
          partner: finalPartnerName
            ? { id: finalPartnerId, name: finalPartnerName }
            : null,
          sideboard: normalizedSideboard,
        };

  return {
    nickname: owner.nickname,
    userId: owner.userId,
    deckName,
    deckDescription,
    instagram,
    commanderName: finalCommanderName || null,
    commanderId: finalCommanderId,
    partnerName: finalPartnerName,
    partnerId: finalPartnerId,
    cards,
    sideboard: normalizedSideboard,
    deckData: deckDataPayload,
    // Sin deckFormat el update conserva el actual y el create usa el default de la DB.
    ...(deckFormat ? { deckFormat } : {}),
    // undefined conserva el valor actual; null lo borra.
    ...(bracketRating !== undefined ? { bracketRating } : {}),
    ...(officialBracket !== undefined ? { officialBracket } : {}),
    ...(bracketData !== undefined
      ? { bracketData: bracketData === null ? Prisma.DbNull : bracketData }
      : {}),
    ...(bracketUpdatedAt !== undefined
      ? { bracketUpdatedAt: bracketUpdatedAt === null ? null : new Date(bracketUpdatedAt) }
      : {}),
  };
}

/**
 * Upsert de un mazo en su propia transaccion Serializable con control de cuota.
 * Devuelve el mazo guardado, o null si `deckId` no pertenece al dueño.
 * Lanza DeckQuotaError si se supera la cuota.
 */
function saveUserDeck(owner, payload) {
  const { userKey } = owner;
  const { deckName, deckId = null, oldDeckName = null } = payload;
  const data = buildUserDeckData(payload, owner);
  const composite = oldDeckName || deckName;

  return serializable(async (tx) => {
    const existing = deckId
      ? await tx.userDeck.findFirst({ where: { id: deckId, userKey } })
      : await tx.userDeck.findUnique({
          where: { userKey_deckName: { userKey, deckName: composite } },
        });
    if (deckId && !existing) return null;
    await enforceDeckQuota(tx, userKey, 'userDeck', existing?.deckName, deckName);
    return existing
      ? tx.userDeck.update({ where: { id: existing.id }, data })
      : tx.userDeck.create({ data: { userKey, ...data } });
  });
}

module.exports = { saveUserDeck };
