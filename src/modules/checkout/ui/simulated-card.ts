/*
 * The simulated Culqi in the browser: turns a test card into a token, as the
 * Custom Checkout does with a real one. The token carries the outcome that
 * scripts/culqi-simulator.mjs answers. The card itself goes nowhere.
 */

const OUTCOMES = {
  "4111111111111111": "approv",
  "4000000000000002": "denied",
  "4000000000000069": "badcrd",
  "4000002760003184": "review",
  "4000000000000119": "unsure",
} as const;

export const TEST_CARDS = [
  { number: "4111 1111 1111 1111", result: "pago aprobado" },
  { number: "4000 0000 0000 0002", result: "pago rechazado" },
  { number: "4000 0000 0000 0069", result: "tarjeta vencida" },
  { number: "4000 0027 6000 3184", result: "verificación del banco (3DS)" },
  { number: "4000 0000 0000 0119", result: "respuesta incierta" },
] as const;

function random(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((byte) => (byte % 36).toString(36)).join("");
}

/** A single-use token for a test card (digits only); null for any other. */
export function tokenizeTestCard(number: string): string | null {
  const outcome = OUTCOMES[number as keyof typeof OUTCOMES];
  return outcome ? `tkn_test_${outcome}${random(10)}` : null;
}

/** The bank's approval, in the shape of Culqi3DS (`parameters3DS`). */
export function authenticateTestCard() {
  return {
    eci: "05",
    xid: random(28),
    cavv: random(28),
    protocolVersion: "2.1.0",
    directoryServerTransactionId: crypto.randomUUID(),
  };
}
