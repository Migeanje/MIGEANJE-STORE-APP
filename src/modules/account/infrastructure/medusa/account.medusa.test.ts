// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteAddress,
  makeDefaultAddress,
  saveAddress,
  setFavorite,
  updateCustomerProfile,
} from "@/modules/account/application/manage-account";
import { isEmailVerified } from "@/modules/account/domain/customer-account";
import {
  anAddress,
  anArequipaAddress,
  anAttemptLimiter,
  NOW,
} from "@/modules/account/testing/account-builders";
import { MEDUSA_UBIGEO } from "@/modules/checkout/testing/medusa-ubigeo";
import { createMedusaClient } from "@/shared/lib/medusa/client";
import {
  createMedusaAccountAuth,
  createMedusaAccountStore,
} from "./account.medusa";

const EMAIL = "ana@correo.pe";
const PASSWORD = "Clave-2026";
const TOKEN = "s%3Asession-of-ana.signature";
const PRODUCTS: Record<string, string> = {
  "cargador-a": "prod_a",
  "cargador-b": "prod_b",
};

/** A small Medusa: one identity, its customer, sessions and favorites. */
function setup({
  registered = true,
  verified = true,
  customer: hasCustomer = registered,
  favorites = ["cargador-a"],
  answers = {},
  customerFailures = 0,
  addresses = [],
}: {
  registered?: boolean;
  verified?: boolean;
  customer?: boolean;
  favorites?: string[];
  /** How many times creating the customer fails first. */
  customerFailures?: number;
  /** As Medusa stores them. */
  addresses?: Record<string, unknown>[];
  /** Forced answers by "METHOD path". */
  answers?: Record<string, () => Response>;
} = {}) {
  const state = {
    registered,
    verified,
    customer: hasCustomer,
    password: PASSWORD,
    favorites: [...favorites],
    profile: {
      first_name: "Ana",
      last_name: "Pérez",
      phone: "987654321" as string | null,
    },
    signedIn: new Set([TOKEN]),
  };
  const calls: { route: string; body: unknown; headers: Headers }[] = [];
  const refuse = (status: number, type: string, code?: string) =>
    Response.json({ type, code, message: "internal" }, { status });
  const favoriteRows = () => ({
    favorites: state.favorites.map((handle) => ({
      product_id: PRODUCTS[handle],
      handle,
      favorited_at: "2026-12-27T10:00:00.000Z",
    })),
  });

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const route = `${init?.method ?? "GET"} ${url.pathname}`;
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ route, body, headers });
    const forced = answers[route];
    if (forced) return forced();

    const session = headers.get("cookie")?.replace("connect.sid=", "") ?? "";
    const hasSession = state.signedIn.has(session);
    switch (route) {
      case "POST /auth/customer/emailpass":
        if (!state.registered || body.password !== state.password) {
          return refuse(401, "unauthorized");
        }
        return Response.json(
          state.verified
            ? { token: "jwt-login" }
            : { token: "jwt-login", verification_required: true },
        );
      case "POST /auth/customer/emailpass/register":
        if (state.registered) return refuse(401, "unauthorized");
        state.registered = true;
        state.verified = false;
        return Response.json({ token: "jwt-register" });
      case "POST /store/customers":
        if (customerFailures > 0) {
          customerFailures -= 1;
          return refuse(500, "api_error");
        }
        if (state.customer) {
          return refuse(422, "duplicate_error", "invalid_request_error");
        }
        state.customer = true;
        Object.assign(state.profile, body);
        return Response.json({ customer: { id: "cus_1" } });
      case "POST /auth/verification/request":
        return Response.json({ verification: {} }, { status: 201 });
      case "POST /auth/verification/confirm":
        return body.code === "good-code"
          ? Response.json({ verified_at: "2026-12-27T10:00:00Z" })
          : refuse(400, "invalid_data");
      case "POST /auth/customer/emailpass/reset-password":
        return new Response("Created", { status: 201 });
      case "POST /auth/customer/emailpass/update":
        if (headers.get("authorization") !== "Bearer reset-token") {
          return refuse(401, "unauthorized");
        }
        state.password = body.password;
        return Response.json({ success: true });
      case "POST /auth/session": {
        const next = "s%3Anew-session.signature";
        state.signedIn.add(next);
        return Response.json(
          { user: { actor_id: state.customer ? "cus_1" : "" } },
          {
            headers: {
              "set-cookie": `connect.sid=${next}; Path=/; HttpOnly; SameSite=Lax`,
            },
          },
        );
      }
      case "DELETE /auth/session":
        if (!hasSession) return refuse(401, "unauthorized");
        state.signedIn.delete(session);
        return Response.json({ success: true });
      case "GET /store/ubigeo":
        return Response.json({ ubigeo: MEDUSA_UBIGEO });
      case "GET /store/products":
        return Response.json({
          products: [PRODUCTS[url.searchParams.get("handle") ?? ""]]
            .filter(Boolean)
            .map((id) => ({ id })),
        });
      default:
        break;
    }
    if (!hasSession) return refuse(401, "unauthorized");
    switch (route) {
      case "POST /store/customers/me":
        Object.assign(state.profile, body);
        return Response.json({ customer: { id: "cus_1" } });
      case "GET /store/customers/me":
        return Response.json({
          customer: {
            id: "cus_1",
            email: EMAIL,
            created_at: "2026-12-01T10:00:00.000Z",
            ...state.profile,
            addresses,
          },
        });
      case "POST /store/customers/me/favorites": {
        const handle = Object.entries(PRODUCTS).find(
          ([, id]) => id === body.product_id,
        )?.[0];
        if (handle) state.favorites.unshift(handle);
        return Response.json(favoriteRows());
      }
      case "DELETE /store/customers/me/favorites/prod_a":
        state.favorites = state.favorites.filter((h) => h !== "cargador-a");
        return Response.json(favoriteRows());
      default:
        return Response.json(favoriteRows());
    }
  });

  const client = createMedusaClient(
    { backendUrl: "http://medusa.test", publishableKey: "pk_test" },
    fetchMock,
  );
  const attempts = anAttemptLimiter();
  return {
    auth: createMedusaAccountAuth({
      client,
      attempts,
      clientHeaders: async () => ({ "x-forwarded-for": "190.12.3.4" }),
    }),
    store: createMedusaAccountStore(client, TOKEN),
    state,
    calls,
    attempts,
    routes: () => calls.map(({ route }) => route),
  };
}

const LOG_IN = {
  clientKeys: ["browser:1"],
  email: EMAIL,
  password: PASSWORD,
  now: NOW,
  previousToken: null,
};
const REGISTER = {
  ...LOG_IN,
  firstName: "Ana",
  lastName: "Pérez",
  phone: null,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logIn", () => {
  it("opens a session of 7 days whose token is Medusa's cookie", async () => {
    const { auth, calls } = setup();

    expect(await auth.logIn(LOG_IN)).toEqual({
      ok: true,
      issued: {
        token: "s%3Anew-session.signature",
        expiresAt: "2026-10-10T15:00:00.000Z",
      },
    });
    const [signIn, session] = calls;
    expect(signIn?.body).toEqual({ email: EMAIL, password: PASSWORD });
    expect(signIn?.headers.get("x-forwarded-for")).toBe("190.12.3.4");
    expect(session?.headers.get("authorization")).toBe("Bearer jwt-login");
  });

  it("counts a wrong password and pauses the client at the limit", async () => {
    const { auth, calls } = setup();
    const wrong = { ...LOG_IN, password: "otra-clave-1" };

    for (let n = 0; n < 3; n += 1) {
      expect(await auth.logIn(wrong)).toEqual({
        ok: false,
        reason: "invalid_credentials",
      });
    }
    calls.length = 0;
    expect(await auth.logIn(LOG_IN)).toEqual({
      ok: false,
      reason: "too_many_attempts",
    });
    expect(calls).toEqual([]);
  });

  it("answers too_many_attempts when Medusa throttles", async () => {
    const { auth } = setup({
      answers: {
        "POST /auth/customer/emailpass": () =>
          Response.json({ type: "too_many_requests" }, { status: 429 }),
      },
    });

    expect(await auth.logIn(LOG_IN)).toEqual({
      ok: false,
      reason: "too_many_attempts",
    });
  });

  it("sends a new link and opens no session while the email is unverified", async () => {
    const { auth, calls, routes } = setup({ verified: false });

    expect(await auth.logIn(LOG_IN)).toEqual({
      ok: false,
      reason: "email_unverified",
    });
    expect(routes()).toEqual([
      "POST /auth/customer/emailpass",
      "POST /auth/verification/request",
    ]);
    expect(calls[1]?.body).toEqual({ entity_id: EMAIL, entity_type: "email" });
  });

  it("still says the email is unverified when the link is throttled", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { auth } = setup({
      verified: false,
      answers: {
        "POST /auth/verification/request": () =>
          Response.json({ type: "too_many_requests" }, { status: 429 }),
      },
    });

    expect(await auth.logIn(LOG_IN)).toMatchObject({
      reason: "email_unverified",
    });
  });

  it("ends this browser's previous session, even one that is gone", async () => {
    const { auth, state } = setup();

    await auth.logIn({ ...LOG_IN, previousToken: TOKEN });
    expect(state.signedIn.has(TOKEN)).toBe(false);
    expect(await auth.logIn({ ...LOG_IN, previousToken: TOKEN })).toMatchObject(
      { ok: true },
    );
  });
});

describe("register", () => {
  it("creates the identity and the customer, sends the link and opens no session", async () => {
    const { auth, calls, routes } = setup({ registered: false });

    expect(await auth.register(REGISTER)).toEqual({ ok: true, issued: null });
    expect(routes()).toEqual([
      "POST /auth/customer/emailpass/register",
      "POST /store/customers",
      "POST /auth/verification/request",
    ]);
    expect(calls[1]?.body).toEqual({
      email: EMAIL,
      first_name: "Ana",
      last_name: "Pérez",
      phone: null,
    });
    expect(calls[1]?.headers.get("authorization")).toBe("Bearer jwt-register");
  });

  it("answers email_taken for an existing account and counts the attempt", async () => {
    const { auth, attempts } = setup();
    const recorded = vi.spyOn(attempts, "recordFailure");

    expect(await auth.register(REGISTER)).toEqual({
      ok: false,
      reason: "email_taken",
    });
    expect(recorded).toHaveBeenCalledWith("browser:1");
  });

  it("answers email_taken for an account that is not confirmed yet", async () => {
    const { auth } = setup({ verified: false });

    expect(await auth.register(REGISTER)).toEqual({
      ok: false,
      reason: "email_taken",
    });
  });

  it("finishes a registration that stopped before creating the customer", async () => {
    const { auth, state } = setup({ verified: false, customer: false });

    expect(await auth.register(REGISTER)).toEqual({ ok: true, issued: null });
    expect(state.customer).toBe(true);
  });

  it("recovers when the customer failed and the email was confirmed since", async () => {
    const { auth, state } = setup({ registered: false, customerFailures: 1 });

    await expect(auth.register(REGISTER)).rejects.toThrow("500");
    state.verified = true;

    // Signing in cannot work yet: it says how to finish and leaves no session.
    expect(await auth.logIn(LOG_IN)).toEqual({
      ok: false,
      reason: "registration_incomplete",
    });
    expect([...state.signedIn]).toEqual([TOKEN]);

    // Registering again with the same password finishes and signs in.
    expect(await auth.register(REGISTER)).toMatchObject({
      ok: true,
      issued: { token: "s%3Anew-session.signature" },
    });
    expect(state.customer).toBe(true);
  });

  it("answers too_many_attempts when Medusa throttles", async () => {
    const { auth } = setup({
      answers: {
        "POST /auth/customer/emailpass/register": () =>
          Response.json({ type: "too_many_requests" }, { status: 429 }),
      },
    });

    expect(await auth.register(REGISTER)).toEqual({
      ok: false,
      reason: "too_many_attempts",
    });
  });
});

describe("the email links", () => {
  it("confirms an email once", async () => {
    const { auth } = setup();

    expect(await auth.confirmEmail("good-code")).toBe(true);
    expect(await auth.confirmEmail("used-or-expired")).toBe(false);
  });

  it("does not call a throttled or failing confirmation an expired link", async () => {
    for (const status of [429, 503]) {
      const { auth } = setup({
        answers: {
          "POST /auth/verification/confirm": () =>
            Response.json({ type: "too_many_requests" }, { status }),
        },
      });

      await expect(auth.confirmEmail("good-code")).rejects.toThrow(
        String(status),
      );
    }
  });

  it("tells Medusa who is using a link", async () => {
    const { auth, calls } = setup();

    await auth.confirmEmail("good-code");
    await auth.resetPassword({
      token: "reset-token",
      email: EMAIL,
      password: "Nueva-2026",
    });
    for (const { headers } of calls) {
      expect(headers.get("x-forwarded-for")).toBe("190.12.3.4");
    }
  });

  it("asks for a reset link", async () => {
    const { auth, calls } = setup();

    await auth.requestPasswordReset(EMAIL);
    expect(calls[0]).toMatchObject({
      route: "POST /auth/customer/emailpass/reset-password",
      body: { identifier: EMAIL },
    });
  });

  it("sets the new password with the link's token", async () => {
    const { auth, state } = setup();
    const change = { email: EMAIL, password: "Nueva-2026" };

    expect(await auth.resetPassword({ ...change, token: "expired" })).toBe(
      false,
    );
    expect(state.password).toBe(PASSWORD);
    expect(await auth.resetPassword({ ...change, token: "reset-token" })).toBe(
      true,
    );
    expect(state.password).toBe("Nueva-2026");
  });

  it("refuses a token that could not travel in a header", async () => {
    const { auth, calls } = setup();

    expect(
      await auth.resetPassword({
        email: EMAIL,
        password: "Nueva-2026",
        token: "a\r\nx: y",
      }),
    ).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("currentAccount", () => {
  it("maps the customer, verified, with its favorites", async () => {
    const account = await setup().auth.currentAccount(TOKEN, NOW);

    expect(account).toMatchObject({
      id: "cus_1",
      firstName: "Ana",
      lastName: "Pérez",
      email: EMAIL,
      phone: "987654321",
      document: null,
      favorites: ["cargador-a"],
    });
    expect(account && isEmailVerified(account)).toBe(true);
  });

  it("answers null without a session or for one Medusa ended", async () => {
    const { auth, calls } = setup();

    expect(await auth.currentAccount(null, NOW)).toBeNull();
    expect(calls).toEqual([]);
    expect(await auth.currentAccount("s%3Aended", NOW)).toBeNull();
  });

  it("lets an outage through instead of signing the customer out", async () => {
    const { auth } = setup({
      answers: {
        "GET /store/customers/me": () =>
          Response.json({ type: "api_error" }, { status: 500 }),
      },
    });

    await expect(auth.currentAccount(TOKEN, NOW)).rejects.toThrow("500");
  });
});

describe("logOut", () => {
  it("destroys the session in Medusa; an ended one is fine", async () => {
    const { auth, state } = setup();

    await auth.logOut(TOKEN);
    expect(state.signedIn.has(TOKEN)).toBe(false);
    await expect(auth.logOut(TOKEN)).resolves.toBeUndefined();
    await expect(auth.logOut(null)).resolves.toBeUndefined();
  });
});

describe("the account store", () => {
  it("saves the names and phone only when they change", async () => {
    const { store, state, routes } = setup();

    await updateCustomerProfile(store, "cus_1", {
      firstName: "Ana María",
      lastName: "Pérez",
      phone: null,
    });
    expect(state.profile).toEqual({
      first_name: "Ana María",
      last_name: "Pérez",
      phone: null,
    });
    expect(routes().filter((route) => route.startsWith("POST"))).toEqual([
      "POST /store/customers/me",
    ]);
  });

  it("adds and removes favorites by product id", async () => {
    const { store, state } = setup();

    await setFavorite(store, "cus_1", "cargador-b", true);
    expect(state.favorites).toEqual(["cargador-b", "cargador-a"]);
    await setFavorite(store, "cus_1", "cargador-a", false);
    expect(state.favorites).toEqual(["cargador-b"]);
  });

  describe("addresses", () => {
    const CASA = {
      id: "cuaddr_1",
      address_name: "Casa",
      address_1: "Av. Larco 1234",
      address_2: "Frente al parque",
      postal_code: "150122",
      is_default_shipping: true,
      created_at: "2026-12-01T10:00:00.000Z",
    };
    const OFICINA = {
      ...CASA,
      id: "cuaddr_2",
      address_name: null,
      address_1: "Calle Mercaderes 210",
      address_2: null,
      postal_code: "040103",
      is_default_shipping: false,
      created_at: "2026-12-02T10:00:00.000Z",
    };
    const NEW_ADDRESS = {
      id: null,
      label: "Playa",
      line: "Malecón 1",
      reference: "",
      ubigeo: anAddress().ubigeo,
      makeDefault: true,
    };

    it("reads them oldest first, with their places by name", async () => {
      const { auth } = setup({ addresses: [OFICINA, CASA] });

      const account = await auth.currentAccount(TOKEN, NOW);
      expect(account?.addresses).toEqual([
        anAddress({ id: "cuaddr_1", line: "Av. Larco 1234" }),
        anArequipaAddress({
          id: "cuaddr_2",
          label: "",
          line: "Calle Mercaderes 210",
        }),
      ]);
      expect(account?.defaultAddressId).toBe("cuaddr_1");
    });

    it("asks for the places only when there are addresses", async () => {
      const { auth, routes } = setup();

      const account = await auth.currentAccount(TOKEN, NOW);
      expect(account).toMatchObject({ addresses: [], defaultAddressId: null });
      expect(routes()).not.toContain("GET /store/ubigeo");
    });

    it("leaves out an address without a known distrito, and logs it", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const { auth } = setup({
        addresses: [{ ...CASA, postal_code: "999999" }, OFICINA],
      });

      const account = await auth.currentAccount(TOKEN, NOW);
      expect(account?.addresses.map(({ id }) => id)).toEqual(["cuaddr_2"]);
      expect(account?.defaultAddressId).toBe("cuaddr_2");
      // The id only: an address is personal data.
      expect(logged).toHaveBeenCalledWith(expect.stringMatching(/cuaddr_1/));
      expect(JSON.stringify(logged.mock.calls)).not.toContain("Larco");
    });

    it("adds one", async () => {
      const { store, calls } = setup({ addresses: [CASA] });

      await saveAddress(store, "cus_1", NEW_ADDRESS);
      expect(calls.filter(({ body }) => body)).toMatchObject([
        {
          route: "POST /store/customers/me/addresses",
          body: {
            address_name: "Playa",
            first_name: "Ana",
            last_name: "Pérez",
            address_1: "Malecón 1",
            address_2: null,
            city: "Miraflores",
            province: "pe-lma",
            postal_code: "150122",
            country_code: "pe",
            is_default_shipping: true,
          },
        },
      ]);
    });

    it("edits one, sending only that one", async () => {
      const { store, calls } = setup({ addresses: [CASA, OFICINA] });

      await saveAddress(store, "cus_1", {
        ...NEW_ADDRESS,
        id: "cuaddr_2",
        makeDefault: false,
      });
      expect(calls.filter(({ body }) => body)).toMatchObject([
        {
          route: "POST /store/customers/me/addresses/cuaddr_2",
          body: { address_1: "Malecón 1", province: "pe-lma" },
        },
      ]);
    });

    it("changes the default one", async () => {
      const { store, calls } = setup({ addresses: [CASA, OFICINA] });

      await makeDefaultAddress(store, "cus_1", "cuaddr_2");
      expect(calls.filter(({ body }) => body)).toMatchObject([
        {
          route: "POST /store/customers/me/addresses/cuaddr_2",
          body: { is_default_shipping: true },
        },
      ]);
    });

    it("deletes the default one and passes the default on", async () => {
      const { store, routes } = setup({ addresses: [CASA, OFICINA] });

      await deleteAddress(store, "cus_1", "cuaddr_1");
      expect(routes().filter((route) => !route.startsWith("GET"))).toEqual([
        "DELETE /store/customers/me/addresses/cuaddr_1",
        "POST /store/customers/me/addresses/cuaddr_2",
      ]);
    });

    it("is calm about one already deleted in another tab", async () => {
      const { store } = setup({
        addresses: [CASA],
        answers: {
          "DELETE /store/customers/me/addresses/cuaddr_1": () =>
            Response.json({ type: "not_found" }, { status: 404 }),
        },
      });

      expect(await deleteAddress(store, "cus_1", "cuaddr_1")).toMatchObject({
        ok: true,
      });
    });
  });

  it("answers null for the id of another customer", async () => {
    expect(await setup().store.findById("cus_2")).toBeNull();
  });
});
