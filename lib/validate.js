const { z } = require("zod");
const { DECK_FORMATS } = require("./deckFormats");

const MAX_CARD_ENTRIES = 500;
const MAX_SIDEBOARD_ENTRIES = 200;
const MAX_JSON_BYTES = 400_000;
// deckData stores full Scryfall card objects (~100 cards), which exceeds 400KB.
const MAX_DECK_DATA_BYTES = 3_000_000;

const MAX_BRACKET_DATA_BYTES = 16_384;

const optStr = (max) => z.string().max(max).nullish();

const jsonSizeOk = (value, maxBytes = MAX_JSON_BYTES) =>
  JSON.stringify(value ?? null).length <= maxBytes;

const entryList = (max, maxBytes = MAX_JSON_BYTES) =>
  z
    .array(z.any())
    .max(max)
    .refine((value) => jsonSizeOk(value, maxBytes), {
      message: "payload_too_large",
    });

const cardRef = z
  .object({ name: optStr(200), id: optStr(100) })
  .partial()
  .nullish();

const deckPayload = z.object({
  deckName: z.string().trim().min(1).max(120),
  deckDescription: optStr(4000),
  instagram: optStr(120),
  commander: cardRef,
  commanderName: optStr(200),
  commanderId: optStr(100),
  partner: cardRef,
  partnerName: optStr(200),
  partnerId: optStr(100),
  cards: entryList(MAX_CARD_ENTRIES).default([]),
  sideboard: entryList(MAX_SIDEBOARD_ENTRIES).default([]),
});

const userDeckSavePayload = deckPayload.extend({
  deckId: optStr(64),
  oldDeckName: optStr(120),
  deckFormat: z.enum(DECK_FORMATS).optional(),
  bracketRating: z
    .number()
    .min(1)
    .max(5)
    .refine((value) => Number.isInteger(value * 2), {
      message: "must_be_multiple_of_0.5",
    })
    .nullish(),
  officialBracket: z.number().int().min(1).max(5).nullish(),
  bracketData: z
    .record(z.string(), z.any())
    .refine((value) => jsonSizeOk(value, MAX_BRACKET_DATA_BYTES), {
      message: "payload_too_large",
    })
    .nullish(),
  bracketUpdatedAt: z.iso.datetime({ offset: true }).nullish(),
  deckData: z
    .any()
    .optional()
    .refine((value) => jsonSizeOk(value, MAX_DECK_DATA_BYTES), {
      message: "payload_too_large",
    }),
});

const cloudDeckSavePayload = deckPayload.extend({
  oldDeckName: optStr(120),
  deckFormat: z.enum(DECK_FORMATS).optional(),
});

const sharedDeckPayload = deckPayload.extend({
  sharedType: z.string().max(20).default("QR"),
  tournamentId: optStr(64),
});

const deckPatchPayload = z.object({
  id: z.string().min(1).max(64),
  deckDescription: optStr(4000),
  instagram: optStr(120),
  deckFormat: z.enum(DECK_FORMATS).optional(),
});

const deckRefPayload = z
  .object({
    id: z.string().min(1).max(64).optional(),
    deckName: z.string().trim().min(1).max(120).optional(),
  })
  .refine((v) => v.id || v.deckName, { message: "id_or_deckName_required" });

const collectionPayload = z.object({
  cards: entryList(20_000, 3_000_000),
});

const wishlistPayload = z.object({
  cards: z.array(z.string().max(200)).max(20_000),
});

const tradeListPayload = z.object({
  cards: z.array(z.string().max(200)).max(5000),
});

const loginPayload = z.object({
  username: z.string().trim().min(1).max(60),
  password: z.string().min(1).max(200),
});

const registerPayload = z.object({
  username: z.string().trim().min(3).max(30),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(128),
  code: z.string().trim().regex(/^\d{6}$/),
});

const emailCodePayload = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  purpose: z.enum(["register", "reset"]),
  language: z.enum(["es", "en", "de", "fr", "it", "ja", "pt"]).default("en"),
});

const resetPasswordPayload = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/),
  password: z.string().min(8).max(128),
});

const resetCodePayload = z.object({
  action: z.literal("verify"),
  email: z.string().trim().toLowerCase().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/),
});

const verifyEmailPayload = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"),
    language: z.enum(["es", "en", "de", "fr", "it", "ja", "pt"]).default("en"),
  }),
  z.object({
    action: z.literal("confirm"),
    code: z.string().trim().regex(/^\d{6}$/),
  }),
]);

/**
 * Valida `data` con `schema`. Si falla responde 400 y devuelve null; si no, devuelve el dato
 * ya limpio (campos desconocidos descartados).
 */
function parseOrReject(res, schema, data) {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  res.status(400).json({
    error: "invalid_payload",
    issues: result.error.issues
      .slice(0, 5)
      .map((i) => ({ path: i.path.join("."), message: i.message })),
  });
  return null;
}

module.exports = {
  verifyEmailPayload,
  emailCodePayload,
  resetPasswordPayload,
  resetCodePayload,
  collectionPayload,
  deckPatchPayload,
  deckPayload,
  cloudDeckSavePayload,
  deckRefPayload,
  loginPayload,
  parseOrReject,
  registerPayload,
  sharedDeckPayload,
  tradeListPayload,
  userDeckSavePayload,
  wishlistPayload,
  z,
};
