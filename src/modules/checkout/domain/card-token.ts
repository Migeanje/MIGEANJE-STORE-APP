import * as z from "zod";

/*
 * What the browser sends instead of a card. Culqi (or its simulator) turns
 * the card into a single-use token in the browser; the card never reaches our
 * server. Everything here comes from the browser: checked, never trusted.
 */

const shortText = z.string().max(200);

/** The bank's answer to a 3DS verification, as Culqi3DS gives it. */
export const cardAuthenticationSchema = z.strictObject({
  eci: shortText,
  xid: shortText,
  cavv: shortText,
  protocolVersion: shortText,
  directoryServerTransactionId: shortText.optional(),
});

export const cardTokenSchema = z.strictObject({
  tokenId: z.string().regex(/^tkn_(?:test|live)_\w{1,64}$/),
  /** Culqi's device fingerprint, for its fraud checks. */
  deviceId: shortText.min(1).nullable(),
  /** Only when the bank asked to verify this same token. */
  authentication: cardAuthenticationSchema.nullable(),
});

export type CardAuthentication = z.infer<typeof cardAuthenticationSchema>;
export type CardToken = z.infer<typeof cardTokenSchema>;
