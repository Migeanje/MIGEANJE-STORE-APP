// A pretend Culqi for local development: no money, no network, no keys.
//
//   pnpm culqi:simulator
//
// The API's Culqi provider talks to it when its .env has
//   CULQI_SECRET_KEY=sk_test_simulated
//   CULQI_API_URL=http://localhost:9100
//
// The token decides the outcome (the storefront's simulated card form makes
// those tokens, see simulated-card.ts). It follows Culqi's documentation, like
// the simulator of the API's tests, not observed behavior of the real one.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export const SIMULATOR_PORT = 9100;
const SECRET_KEY = "sk_test_simulated";

const id = (prefix) => `${prefix}_test_${randomBytes(8).toString("hex")}`;

const failure = (status, type, extra = {}) => ({
  status,
  body: { object: "error", type, merchant_message: "Simulated", ...extra },
});

/** `log` gets one line per charge and refund, without personal data. */
export function createCulqiSimulator({ log = () => {} } = {}) {
  /** Newest first, like Culqi's lists. */
  const charges = [];
  const refunds = [];
  const usedTokens = new Set();

  function createCharge(input) {
    const token = String(input.source_id ?? "");
    const outcome = /^tkn_test_([a-z]{6})\w{10}$/.exec(token)?.[1];
    if (
      !outcome ||
      usedTokens.has(token) ||
      !Number.isInteger(input.amount) ||
      input.amount < 100
    ) {
      return failure(422, "parameter_error");
    }
    if (outcome === "review") {
      const eci = input.authentication_3DS?.eci;
      if (eci !== "05") return { status: 200, body: { action_code: "REVIEW" } };
    }
    // Cut the connection: nobody knows whether there was a charge.
    if (outcome === "unsure") return "drop";

    usedTokens.add(token);
    const declineCode = {
      denied: "insufficient_funds",
      badcrd: "expired_card",
    }[outcome];
    const charge = {
      object: "charge",
      id: id("chr"),
      creation_date: Date.now(),
      amount: input.amount,
      amount_refunded: 0,
      currency_code: input.currency_code,
      email: input.email,
      metadata: input.metadata ?? {},
      capture: !declineCode,
      outcome: declineCode
        ? {
            type: "card_error",
            code: "card_declined",
            decline_code: declineCode,
          }
        : { type: "venta_exitosa", code: "AUT0000" },
    };
    charges.unshift(charge);
    return declineCode
      ? failure(402, "card_error", {
          charge_id: charge.id,
          code: "card_declined",
          decline_code: declineCode,
        })
      : { status: 201, body: charge };
  }

  function createRefund(input) {
    const charge = charges.find((entry) => entry.id === input.charge_id);
    if (!charge) return failure(404, "resource_error");
    const left = charge.amount - charge.amount_refunded;
    if (!Number.isInteger(input.amount) || input.amount > left) {
      return failure(422, "parameter_error");
    }
    charge.amount_refunded += input.amount;
    const refund = {
      object: "refund",
      id: id("ref"),
      creation_date: Date.now(),
      charge_id: charge.id,
      amount: input.amount,
      reason: input.reason,
      status: "Completa",
    };
    refunds.unshift(refund);
    return { status: 201, body: refund };
  }

  function list(rows, query) {
    const limit = Number(query.get("limit") ?? 50);
    const after = query.get("after");
    const start = after ? rows.findIndex((row) => row.id === after) + 1 : 0;
    const data = rows.slice(start, start + limit);
    const more = rows.length > start + limit;
    return {
      status: 200,
      body: {
        data,
        paging: {
          cursors: { before: data[0]?.id, after: data.at(-1)?.id },
          ...(more && { next: `?limit=${limit}&after=${data.at(-1)?.id}` }),
        },
      },
    };
  }

  function answer(method, url, input) {
    const [, resource, rowId] =
      /^\/v2\/(charges|refunds)(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
    if (!resource) return failure(404, "resource_error");
    const rows = resource === "charges" ? charges : refunds;
    if (method === "POST") {
      const result =
        resource === "charges" ? createCharge(input) : createRefund(input);
      const what =
        result === "drop"
          ? "no answer"
          : (result.body.id ??
            result.body.action_code ??
            result.body.decline_code ??
            result.body.type);
      log(`${resource} ${input.amount} -> ${what}`);
      return result;
    }
    if (!rowId) return list(rows, url.searchParams);
    const row = rows.find((entry) => entry.id === rowId);
    return row ? { status: 200, body: row } : failure(404, "resource_error");
  }

  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    let result;
    if (request.headers.authorization !== `Bearer ${SECRET_KEY}`) {
      result = failure(401, "authentication_error");
    } else {
      try {
        result = answer(
          request.method,
          new URL(request.url ?? "/", "http://localhost"),
          text ? JSON.parse(text) : {},
        );
      } catch {
        result = failure(400, "invalid_request_error");
      }
    }
    if (result === "drop") {
      request.socket.destroy();
      return;
    }
    response.writeHead(result.status, { "content-type": "application/json" });
    response.end(JSON.stringify(result.body));
  });
  return { server, charges, refunds };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { server } = createCulqiSimulator({ log: console.log });
  // This machine only.
  server.listen(SIMULATOR_PORT, "127.0.0.1", () => {
    console.log(`Simulated Culqi on http://localhost:${SIMULATOR_PORT}`);
  });
}
