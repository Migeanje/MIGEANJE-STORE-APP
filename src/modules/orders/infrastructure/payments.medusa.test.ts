// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import { createMedusaCheckoutPayments } from "./payments.medusa";

const CART = "cart_01TEST";
const REQUEST = {
  cartId: CART,
  email: "ana@correo.pe",
  total: 19990,
  token: {
    tokenId: "tkn_test_approv0000000000",
    deviceId: null,
    authentication: null,
  },
};

type Json = Record<string, unknown>;
type Session = { id: string; provider_id: string; status: string; data: Json };

/** What completing does to the cart, and answers. */
type Completion = (state: State) => Response | Promise<Response>;
type State = {
  completed: boolean;
  total: number;
  collection: { id: string; sessions: Session[] } | null;
  /** What the cart costs once its shipping is chosen again. */
  repricedTotal?: number;
  shippingOptions?: number;
  /** What a new payment session is made for, when it is not the total. */
  sessionAmount?: number;
  /** The cart can no longer be read: it answers this status. */
  unreadable?: number;
};

const refuse = (status: number, code?: string) =>
  Response.json({ type: "not_allowed", code, message: "internal" }, { status });
const orderAnswer = () =>
  Response.json({
    type: "order",
    order: {
      id: "order_01TEST",
      display_id: 42,
      // 23:30 of December 31 in Lima.
      created_at: "2027-01-01T04:30:00.000Z",
    },
  });
const place: Completion = (state) => {
  state.completed = true;
  return orderAnswer();
};
const settle =
  (data: Json, status = "error"): Completion =>
  (state) => {
    const session = state.collection?.sessions[0];
    if (session)
      Object.assign(session, { status }).data = {
        ...session.data,
        ...data,
      };
    return refuse(400);
  };

function setup(
  completions: Completion[] = [place],
  initial: Partial<State> = {},
  clientHeaders = async () => ({ "x-forwarded-for": "190.12.3.4" }),
) {
  const state: State = {
    completed: false,
    total: 199.9,
    collection: null,
    ...initial,
  };
  const calls: { route: string; body: Json | null; headers: Headers }[] = [];
  let sessions = 0;
  const cart = () => ({
    id: CART,
    completed_at: state.completed ? "2026-12-28T10:00:00Z" : null,
    total: state.total,
    payment_collection: state.collection && {
      id: state.collection.id,
      payment_sessions: state.collection.sessions,
    },
  });

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const { pathname } = new URL(String(input));
    const route = `${init?.method ?? "GET"} ${pathname}`;
    const body = init?.body ? (JSON.parse(String(init.body)) as Json) : null;
    calls.push({ route, body, headers: new Headers(init?.headers) });
    switch (route) {
      case `GET /store/carts/${CART}`:
        return state.unreadable
          ? refuse(state.unreadable)
          : Response.json({ cart: cart() });
      case "POST /store/payment-collections":
        state.collection = { id: "paycol_1", sessions: [] };
        return Response.json({
          payment_collection: { id: "paycol_1", payment_sessions: [] },
        });
      case "POST /store/payment-collections/paycol_1/payment-sessions": {
        sessions += 1;
        const session = {
          id: `payses_new${sessions}`,
          provider_id: "pp_culqi_culqi",
          status: "pending",
          data: {
            amount_cents: state.sessionAmount ?? Math.round(state.total * 100),
          },
        };
        if (state.collection) state.collection.sessions = [session];
        return Response.json({
          payment_collection: { id: "paycol_1", payment_sessions: [session] },
        });
      }
      case "GET /store/shipping-options":
        return Response.json({
          shipping_options: Array.from(
            { length: state.shippingOptions ?? 1 },
            (_, index) => ({ id: `so_${index + 1}` }),
          ),
        });
      case `POST /store/carts/${CART}/shipping-methods`:
        state.total = state.repricedTotal ?? state.total;
        return Response.json({ cart: cart() });
      case `POST /store/carts/${CART}/complete`: {
        const next = completions.shift();
        if (!next) throw new Error("Completed more times than expected");
        return next(state);
      }
      default:
        return pathname.includes("/payment-sessions/")
          ? Response.json({ payment_collection: {} })
          : refuse(404);
    }
  });
  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    fetchMock,
  );
  return {
    payments: createMedusaCheckoutPayments({
      client,
      clientHeaders,
    }),
    state,
    calls,
    completed: () => calls.filter(({ route }) => route.endsWith("/complete")),
    sent: () =>
      calls.find(({ route }) => route.includes("/payment-sessions/"))?.body,
  };
}

function withSession(status: string, data: Json = {}): Partial<State> {
  return {
    collection: {
      id: "paycol_1",
      sessions: [
        {
          id: "payses_old",
          provider_id: "pp_culqi_culqi",
          status,
          data: { amount_cents: 19990, ...data },
        },
      ],
    },
  };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("pay", () => {
  it("prepares the session, hands over the token and places the order", async () => {
    const { payments, calls, sent, completed } = setup();

    expect(await payments.pay(REQUEST)).toEqual({
      kind: "placed",
      orderId: "order_01TEST",
      // The year is Lima's, still 2026.
      number: "MG-2026-000042",
    });
    expect(calls.map(({ route }) => route)).toEqual([
      `GET /store/carts/${CART}`,
      "POST /store/payment-collections",
      "POST /store/payment-collections/paycol_1/payment-sessions",
      "POST /store/payment-collections/paycol_1/payment-sessions/payses_new1",
      `POST /store/carts/${CART}/complete`,
    ]);
    expect(sent()).toEqual({
      client_data: { token_id: REQUEST.token.tokenId, email: REQUEST.email },
    });
    expect(completed()[0]?.headers.get("x-forwarded-for")).toBe("190.12.3.4");
  });

  it("never completes a cart whose total is not the one shown", async () => {
    const { payments, completed } = setup([place], { total: 209.9 });

    await expect(payments.pay(REQUEST)).rejects.toThrow("20990");
    expect(completed()).toHaveLength(0);
  });

  it("reuses a session after a decline, with the new token", async () => {
    const { payments, calls } = setup(
      [place],
      withSession("error", { charge_status: "declined" }),
    );

    expect(await payments.pay(REQUEST)).toMatchObject({ kind: "placed" });
    expect(calls.map(({ route }) => route)).toEqual([
      `GET /store/carts/${CART}`,
      "POST /store/payment-collections/paycol_1/payment-sessions/payses_old",
      `POST /store/carts/${CART}/complete`,
    ]);
  });

  it("replaces a session made for another total", async () => {
    const { payments, calls } = setup(
      [place],
      withSession("pending", { amount_cents: 100 }),
    );

    await payments.pay(REQUEST);
    expect(calls.map(({ route }) => route)).toContain(
      "POST /store/payment-collections/paycol_1/payment-sessions",
    );
  });

  it.each([
    ["declined", "declined"],
    ["declined", "check_card"],
    ["failed", "try_again"],
    ["failed", "authentication_failed"],
  ])("tells %s (%s) from the session", async (charge_status, reason) => {
    const { payments } = setup([
      settle({ charge_status, decline_reason: reason }),
    ]);

    expect(await payments.pay(REQUEST)).toEqual({ kind: "declined", reason });
  });

  it("asks for the bank's verification, then sends it with the same token", async () => {
    const first = setup([
      settle({ charge_status: "requires_3ds" }, "requires_more"),
    ]);
    expect(await first.payments.pay(REQUEST)).toEqual({ kind: "authenticate" });

    const authentication = {
      eci: "05",
      xid: "x",
      cavv: "c",
      protocolVersion: "2.1.0",
    };
    const second = setup(
      [place],
      withSession("requires_more", { charge_status: "requires_3ds" }),
    );
    await second.payments.pay({
      ...REQUEST,
      token: { ...REQUEST.token, deviceId: "device", authentication },
    });
    expect(second.sent()).toEqual({
      client_data: {
        token_id: REQUEST.token.tokenId,
        email: REQUEST.email,
        device_finger_print_id: "device",
        authentication_3DS: authentication,
      },
    });
  });

  describe("when the bank's verification does not settle it", () => {
    const verified = {
      ...REQUEST,
      token: {
        ...REQUEST.token,
        authentication: {
          eci: "05",
          xid: "x",
          cavv: "c",
          protocolVersion: "2.1.0",
        },
      },
    };

    it("does not ask for a second verification of the same token", async () => {
      const { payments } = setup(
        [settle({ charge_status: "requires_3ds" }, "requires_more")],
        withSession("requires_more", { charge_status: "requires_3ds" }),
      );

      expect(await payments.pay(verified)).toEqual({
        kind: "declined",
        reason: "authentication_failed",
      });
    });

    it.each([
      ["verified", verified],
      ["new", REQUEST],
    ])(
      "says try again when the API could not check a %s token",
      async (_, request) => {
        const { payments } = setup(
          [
            settle(
              { charge_status: "requires_3ds", decline_reason: "try_again" },
              "requires_more",
            ),
          ],
          withSession("requires_more", { charge_status: "requires_3ds" }),
        );

        expect(await payments.pay(request)).toEqual({
          kind: "declined",
          reason: "try_again",
        });
      },
    );
  });

  it("is pending when Medusa replaced the session: it charged and gave back", async () => {
    const { payments } = setup(
      [
        (state) => {
          const session = state.collection?.sessions[0];
          if (session) session.id = "payses_recreated";
          return refuse(400, "something_new");
        },
      ],
      withSession("pending"),
    );

    expect(await payments.pay(REQUEST)).toEqual({ kind: "pending" });
  });

  describe("when Medusa's total is not the one shown", () => {
    it("chooses the shipping again and pays if that settles it", async () => {
      const { payments, calls } = setup([place], {
        total: 194.9,
        repricedTotal: 199.9,
      });

      expect(await payments.pay(REQUEST)).toMatchObject({ kind: "placed" });
      expect(
        calls.find(({ route }) => route.endsWith("/shipping-methods"))?.body,
      ).toEqual({ option_id: "so_1" });
    });

    it("does not guess between several shipping options", async () => {
      const { payments, calls } = setup([], {
        total: 194.9,
        repricedTotal: 199.9,
        shippingOptions: 2,
      });

      await expect(payments.pay(REQUEST)).rejects.toThrow("19490");
      expect(calls.map(({ route }) => route).join()).not.toContain(
        "shipping-methods",
      );
    });

    it("charges nothing if it does not", async () => {
      const { payments, completed } = setup([], { total: 194.9 });

      await expect(payments.pay(REQUEST)).rejects.toThrow("19490");
      expect(completed()).toHaveLength(0);
    });
  });

  it.each([
    ["unknown", settle({ charge_status: "unknown" })],
    ["captured without an order", settle({ charge_status: "captured" })],
    ["authorized, under review", settle({}, "authorized")],
  ])("is pending when the charge is %s", async (_, completion) => {
    expect(await setup([completion]).payments.pay(REQUEST)).toEqual({
      kind: "pending",
    });
  });

  it("charges nothing when it cannot say who is paying", async () => {
    const { payments, calls } = setup([], {}, async () => {
      throw new Error("STOREFRONT_SERVER_SECRET is missing");
    });

    // Certain, so an error: never "you may have paid".
    await expect(payments.pay(REQUEST)).rejects.toThrow("is missing");
    expect(calls.map(({ route }) => route).join()).not.toContain("payses_");
  });

  it("charges nothing with a session for another amount", async () => {
    const { payments, completed } = setup([], { sessionAmount: 100 });

    await expect(payments.pay(REQUEST)).rejects.toThrow("no payment session");
    expect(completed()).toHaveLength(0);
  });

  describe("when completing gives no clear answer", () => {
    // Every refusal is a 400. This is a charge Medusa failed to record.
    it("is pending after a 200 without an order", async () => {
      const { payments } = setup(
        [() => Response.json({ type: "cart", cart: {} })],
        withSession("error", {
          charge_status: "declined",
          decline_reason: "declined",
        }),
      );

      expect(await payments.pay(REQUEST)).toEqual({ kind: "pending" });
    });

    it.each([
      ["a refusal", () => refuse(400, "something_new")],
      ["a 500", () => refuse(500)],
    ])(
      "is pending when the cart cannot be read after %s",
      async (_, answer) => {
        const { payments } = setup([
          (state) => {
            state.unreadable = 500;
            return answer();
          },
        ]);

        expect(await payments.pay(REQUEST)).toEqual({ kind: "pending" });
      },
    );

    it("is pending when the order of a completed cart does not arrive", async () => {
      const { payments } = setup([
        (state) => {
          state.completed = true;
          return refuse(500);
        },
        () => refuse(500),
      ]);

      expect(await payments.pay(REQUEST)).toEqual({ kind: "pending" });
    });

    const lost: Completion = () => {
      throw new TypeError("fetch failed");
    };

    it("finds the order if the cart was completed", async () => {
      const { payments } = setup([
        (state) => {
          state.completed = true;
          throw new TypeError("fetch failed");
        },
        orderAnswer,
      ]);

      expect(await payments.pay(REQUEST)).toMatchObject({ kind: "placed" });
    });

    it.each([
      ["no answer", lost],
      ["a 500", () => refuse(500)],
      ["another request completing it", () => refuse(409)],
    ])(
      "is pending after %s: never an invitation to pay again",
      async (_, completion) => {
        expect(await setup([completion]).payments.pay(REQUEST)).toEqual({
          kind: "pending",
        });
      },
    );

    it("does not mistake an earlier decline for the answer", async () => {
      const { payments } = setup(
        [lost],
        withSession("error", {
          charge_status: "declined",
          decline_reason: "declined",
        }),
      );

      expect(await payments.pay(REQUEST)).toEqual({ kind: "pending" });
    });
  });

  it.each([
    [429, undefined, { kind: "too_many_attempts" }],
    [400, "receipt_required", { kind: "receipt_required" }],
    [400, "variant_unavailable", { kind: "stock_changed" }],
    [400, "quantity_limit", { kind: "stock_changed" }],
    [400, "insufficient_inventory", { kind: "stock_changed" }],
    // Refused before charging, for a reason nobody planned.
    [400, "something_new", { kind: "refused" }],
  ])("maps %d %s", async (status, code, outcome) => {
    const { payments } = setup([() => refuse(status, code)]);

    expect(await payments.pay(REQUEST)).toEqual(outcome);
  });

  it("never logs the token or the email", async () => {
    const { payments } = setup([() => refuse(400, "something_new")]);

    await payments.pay(REQUEST);
    const log = JSON.stringify(logged.mock.calls);
    expect(log).toContain("something_new");
    expect(log).not.toContain("tkn_");
    expect(log).not.toContain(REQUEST.email);
  });
});

describe("placedOrder", () => {
  it("finds the order of a completed cart", async () => {
    const { payments } = setup([orderAnswer], { completed: true });
    expect(await payments.placedOrder(CART)).toEqual({
      orderId: "order_01TEST",
      number: "MG-2026-000042",
    });
  });

  it("never completes a cart that is still open", async () => {
    const { payments, completed } = setup([]);
    expect(await payments.placedOrder(CART)).toBeNull();
    expect(completed()).toHaveLength(0);
  });
});

describe("placedOrder, when Medusa does not cooperate", () => {
  it.each([429, 409, 500])(
    "is unconfirmed when the order of a completed cart answers %d",
    async (status) => {
      const { payments } = setup([() => refuse(status)], { completed: true });
      expect(await payments.placedOrder(CART)).toBe("unconfirmed");
    },
  );

  it("is null for a cart that no longer exists", async () => {
    const { payments } = setup([], { unreadable: 404 });
    expect(await payments.placedOrder(CART)).toBeNull();
    expect(await payments.isCompleted(CART)).toBe(false);
  });

  it("tells a completed cart without spending an attempt", async () => {
    const paid = setup([], { completed: true });
    expect(await paid.payments.isCompleted(CART)).toBe(true);
    expect(paid.completed()).toHaveLength(0);
    expect(await setup([]).payments.isCompleted(CART)).toBe(false);
  });
});

describe("isPending", () => {
  it.each([
    ["unknown", "error", { charge_status: "unknown" }, true],
    ["captured", "captured", { charge_status: "captured" }, true],
    ["authorized", "authorized", {}, true],
    ["declined", "error", { charge_status: "declined" }, false],
    ["new", "pending", {}, false],
  ])("for a session that is %s", async (_, status, data, pending) => {
    const { payments } = setup([], withSession(status, data));

    expect(await payments.isPending(CART)).toBe(pending);
  });

  it("is false without a session", async () => {
    expect(await setup([]).payments.isPending(CART)).toBe(false);
  });
});
