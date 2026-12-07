const { applyCors, handleCorsPreflight } = require(process.cwd() + '/lib/cors');
const { prisma } = require('../../lib/prisma');
const { requireOwner } = require('../../lib/auth');
const { lookupNicknames } = require('../../lib/userLookup');
const { sendServerError } = require('../../lib/httpError');

const MAX_DECKS = 500;
const MAX_PUBLIC_DECKS = 1000;
const MAX_PAGE_SIZE = 25;

module.exports = async (req, res) => {
  applyCors(req, res);
  if (handleCorsPreflight(req, res)) return;
  try {
    if (req.method !== 'GET') return res.status(405).end();

    const auth = requireOwner(req, res);
    if (!auth) return;

    const hasUserKeyQuery =
      typeof req.query.userKey === 'string' && req.query.userKey.trim().length > 0;

    const rawLimit = typeof req.query.limit === 'string' ? req.query.limit.trim() : '';
    const paginated = hasUserKeyQuery && rawLimit !== '';
    const pageLimit = paginated ? Number(rawLimit) : null;
    if (paginated && !(Number.isInteger(pageLimit) && pageLimit >= 1 && pageLimit <= MAX_PAGE_SIZE)) {
      return res.status(400).json({
        error: 'invalid_limit',
        message: `limit must be an integer between 1 and ${MAX_PAGE_SIZE}`,
      });
    }
    const cursor =
      paginated && typeof req.query.cursor === 'string' && req.query.cursor.trim()
        ? req.query.cursor.trim()
        : null;

    const where = hasUserKeyQuery
      ? { userKey: auth.userKey }
      : { commanderName: { not: null } };

    const rows = await prisma.userDeck.findMany(
      !paginated
        ? {
            where,
            orderBy: { updatedAt: 'desc' },
            take: hasUserKeyQuery ? MAX_DECKS : MAX_PUBLIC_DECKS,
          }
        : {
            where,
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take: pageLimit + 1,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          },
    );
    const hasMore = paginated && rows.length > pageLimit;
    const decks = hasMore ? rows.slice(0, pageLimit) : rows;

    const missing = decks
      .filter((deck) => !deck.nickname)
      .map((deck) => deck.userId || deck.userKey);
    const nicknames = await lookupNicknames(missing);

    const responseDecks = decks.map((deck) => ({
      ...deck,
      nickname:
        deck.nickname ?? nicknames.get(deck.userId || deck.userKey) ?? null,
      downloadCount: Number(deck.downloadCount ?? 0),
      sideboard: Array.isArray(deck.sideboard) ? deck.sideboard : [],
      deckData:
        deck.deckData && typeof deck.deckData === 'object'
          ? deck.deckData
          : {
              cards: deck.cards,
              commander: deck.commanderName
                ? { name: deck.commanderName, id: deck.commanderId }
                : null,
              partner: deck.partnerName
                ? { name: deck.partnerName, id: deck.partnerId }
                : null,
              sideboard: Array.isArray(deck.sideboard) ? deck.sideboard : [],
            },
      commander: deck.commanderName
        ? { name: deck.commanderName, id: deck.commanderId }
        : null,
      partner: deck.partnerName
        ? { name: deck.partnerName, id: deck.partnerId }
        : null,
    }));

    res.status(200).json(
      paginated
        ? { decks: responseDecks, nextCursor: hasMore ? decks[decks.length - 1].id : null }
        : { decks: responseDecks },
    );
  } catch (e) {
    sendServerError(res, '/api/decks/list', e);
  }
};
