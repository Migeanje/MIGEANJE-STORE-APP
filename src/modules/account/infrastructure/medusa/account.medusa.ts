import * as z from "zod";
import type {
  AccountAuth,
  CustomerAccountStore,
  LogInRequest,
  OpenedSession,
} from "@/modules/account/application/ports";
import type {
  AccountAddress,
  CustomerAccount,
} from "@/modules/account/domain/customer-account";
import { sessionExpiry } from "@/modules/account/domain/session";
import {
  type MedusaPlaces,
  readMedusaPlaces,
} from "@/modules/checkout/infrastructure/ubigeo.medusa";
import type { AttemptLimiter } from "@/shared/lib/attempt-limiter";
import {
  type MedusaClient,
  MedusaRequestError,
} from "@/shared/lib/medusa/client";
import {
  MEDUSA_SESSION_COOKIE,
  sessionHeaders,
} from "@/shared/lib/medusa/session";

/*
 * Accounts over Medusa (API ADR 0004). Medusa owns passwords, sessions and
 * email verification. The session token of the storefront's cookie is the
 * value of Medusa's own session cookie; the JWTs are used once and never
 * stored. The customer always comes from the session, never from an id.
 */

const anything = z.unknown();
const tokenSchema = z.object({ token: z.string() });
const signInSchema = tokenSchema.extend({
  verification_required: z.boolean().optional(),
});
/** `actor_id` is the customer, empty for an identity without one. */
const sessionSchema = z.object({ user: z.object({ actor_id: z.string() }) });
const addressSchema = z.object({
  id: z.string(),
  address_name: z.string().nullable(),
  address_1: z.string().nullable(),
  address_2: z.string().nullable(),
  /** The distrito's ubigeo code. */
  postal_code: z.string().nullable(),
  is_default_shipping: z.boolean(),
  created_at: z.string(),
});
const customerSchema = z.object({
  customer: z.object({
    addresses: z.array(addressSchema),
    id: z.string(),
    email: z.string(),
    first_name: z.string().nullable(),
    last_name: z.string().nullable(),
    phone: z.string().nullable(),
    created_at: z.string(),
  }),
});
const favoritesSchema = z.object({
  favorites: z.array(z.object({ product_id: z.string(), handle: z.string() })),
});
const productIdsSchema = z.object({
  products: z.array(z.object({ id: z.string() })),
});

function hasStatus(error: unknown, status: number): boolean {
  return error instanceof MedusaRequestError && error.status === status;
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

function logFailure(what: string, error: unknown) {
  console.error(
    `${what} failed:`,
    error instanceof Error ? error.message : "unknown error",
  );
}

/** The value of Medusa's session cookie in an answer. */
function sessionTokenOf(response: Response | undefined): string {
  const prefix = `${MEDUSA_SESSION_COOKIE}=`;
  const token = response?.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(prefix))
    ?.slice(prefix.length)
    .split(";")[0];
  if (!token) throw new Error("Medusa opened a session without its cookie.");
  return token;
}

type LoadedCustomer = {
  account: CustomerAccount;
  /** Favorite product ids by slug. */
  productIds: ReadonlyMap<string, string>;
};

type MedusaAddress = z.infer<typeof addressSchema>;

/** The address book, oldest first. Without a known distrito, skipped. */
async function toAddressBook(
  client: MedusaClient,
  rows: readonly MedusaAddress[],
): Promise<Pick<CustomerAccount, "addresses" | "defaultAddressId">> {
  if (rows.length === 0) return { addresses: [], defaultAddressId: null };
  const places = await readMedusaPlaces(client);
  const sorted = rows.toSorted(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const addresses = sorted.flatMap((row): AccountAddress[] => {
    const ubigeo = places.resolve(row.postal_code ?? "");
    if (!ubigeo) {
      // The id only: an address is personal data.
      console.error(`Skipped address ${row.id}: unknown distrito`);
      return [];
    }
    return [
      {
        id: row.id,
        label: row.address_name ?? "",
        line: row.address_1 ?? "",
        reference: row.address_2 ?? "",
        ubigeo,
      },
    ];
  });
  const marked = sorted.find(({ is_default_shipping }) => is_default_shipping);
  const main =
    addresses.find(({ id }) => id === marked?.id) ?? addresses[0] ?? null;
  return { addresses, defaultAddressId: main?.id ?? null };
}

/** The customer of a session, or null when Medusa ended it. */
async function readCustomer(
  client: MedusaClient,
  token: string,
): Promise<LoadedCustomer | null> {
  const headers = sessionHeaders(token);
  try {
    const [{ customer }, { favorites }] = await Promise.all([
      client.get("/store/customers/me", { schema: customerSchema, headers }),
      client.get("/store/customers/me/favorites", {
        schema: favoritesSchema,
        headers,
      }),
    ]);
    return {
      account: {
        id: customer.id,
        firstName: customer.first_name ?? "",
        lastName: customer.last_name ?? "",
        email: customer.email,
        // Medusa opens no session before the email is verified. It does not
        // say when that was: this date only means "verified".
        emailVerifiedAt: customer.created_at,
        phone: customer.phone || null,
        document: null,
        ...(await toAddressBook(client, customer.addresses)),
        favorites: favorites.map(({ handle }) => handle),
        createdAt: customer.created_at,
      },
      productIds: new Map(
        favorites.map(({ handle, product_id }) => [handle, product_id]),
      ),
    };
  } catch (error) {
    if (hasStatus(error, 401)) return null;
    throw error;
  }
}

export type MedusaAccountAuthDeps = {
  client: MedusaClient;
  /** The storefront's own limiter; Medusa adds its limits. */
  attempts: AttemptLimiter;
  /** Who is asking, for Medusa's per-IP limits. */
  clientHeaders: () => Promise<Record<string, string>>;
};

export function createMedusaAccountAuth({
  client,
  attempts,
  clientHeaders,
}: MedusaAccountAuthDeps): AccountAuth {
  function assertClientKeys(clientKeys: readonly string[]) {
    if (clientKeys.length === 0) {
      throw new RangeError("Signing in needs at least one client key");
    }
  }
  const isBlocked = (keys: readonly string[]) =>
    keys.some((key) => attempts.isBlocked(key));
  const recordFailure = (keys: readonly string[]) => {
    for (const key of keys) attempts.recordFailure(key);
  };

  /**
   * Medusa's answer to the credentials: null when they are wrong,
   * "throttled" when Medusa refuses to check them.
   */
  async function checkCredentials(email: string, password: string) {
    try {
      return await client.post("/auth/customer/emailpass", {
        schema: signInSchema,
        body: { email, password },
        headers: await clientHeaders(),
      });
    } catch (error) {
      if (hasStatus(error, 401)) return null;
      if (hasStatus(error, 429)) return "throttled";
      throw error;
    }
  }

  /**
   * Emails a new confirmation link. A failure (e.g. Medusa's own limit) is
   * only logged: signing in again asks for another one.
   */
  async function sendVerification(email: string, token: string) {
    try {
      await client.post("/auth/verification/request", {
        schema: anything,
        body: { entity_id: email, entity_type: "email" },
        headers: { ...(await clientHeaders()), ...bearer(token) },
      });
    } catch (error) {
      logFailure("Requesting an email verification", error);
    }
  }

  async function endSession(token: string) {
    try {
      await client.delete("/auth/session", {
        schema: anything,
        headers: sessionHeaders(token),
      });
    } catch (error) {
      // Already ended.
      if (!hasStatus(error, 401)) throw error;
    }
  }

  /** Null, and no session, for an identity without a customer. */
  async function openSession(
    jwt: string,
    { now, previousToken }: Pick<LogInRequest, "now" | "previousToken">,
  ): Promise<OpenedSession | null> {
    let response: Response | undefined;
    const { user } = await client.post("/auth/session", {
      schema: sessionSchema,
      body: {},
      headers: bearer(jwt),
      onResponse: (answer) => {
        response = answer;
      },
    });
    const token = sessionTokenOf(response);
    if (user.actor_id === "") {
      await endSession(token);
      return null;
    }
    if (previousToken) {
      await endSession(previousToken).catch((error) =>
        logFailure("Ending the previous session", error),
      );
    }
    return { token, expiresAt: sessionExpiry(now).toISOString() };
  }

  return {
    async logIn(request) {
      const { clientKeys, email, password } = request;
      assertClientKeys(clientKeys);
      if (isBlocked(clientKeys)) {
        return { ok: false, reason: "too_many_attempts" };
      }
      const answer = await checkCredentials(email, password);
      if (!answer) {
        recordFailure(clientKeys);
        return { ok: false, reason: "invalid_credentials" };
      }
      if (answer === "throttled") {
        return { ok: false, reason: "too_many_attempts" };
      }
      if (answer.verification_required) {
        await sendVerification(email, answer.token);
        return { ok: false, reason: "email_unverified" };
      }
      const issued = await openSession(answer.token, request);
      return issued
        ? { ok: true, issued }
        : { ok: false, reason: "registration_incomplete" };
    },

    async register(request) {
      const { clientKeys, email, password, ...person } = request;
      assertClientKeys(clientKeys);
      if (isBlocked(clientKeys)) {
        return { ok: false, reason: "too_many_attempts" };
      }
      const createCustomer = (jwt: string) =>
        client.post("/store/customers", {
          schema: anything,
          body: {
            email,
            first_name: person.firstName,
            last_name: person.lastName,
            phone: person.phone,
          },
          headers: bearer(jwt),
        });

      let jwt: string;
      try {
        const answer = await client.post("/auth/customer/emailpass/register", {
          schema: tokenSchema,
          body: { email, password },
          headers: await clientHeaders(),
        });
        jwt = answer.token;
      } catch (error) {
        if (hasStatus(error, 429)) {
          return { ok: false, reason: "too_many_attempts" };
        }
        if (!hasStatus(error, 401)) throw error;
        // The email has an identity. If an earlier registration stopped
        // before creating the customer, the same password finishes it, also
        // when the email was confirmed in between.
        const taken = { ok: false, reason: "email_taken" } as const;
        recordFailure(clientKeys);
        const existing = await checkCredentials(email, password);
        if (!existing || existing === "throttled") return taken;
        try {
          await createCustomer(existing.token);
        } catch (createError) {
          // 422: the customer exists, only the email is not confirmed yet.
          // 400: a complete account.
          if (hasStatus(createError, 422) || hasStatus(createError, 400)) {
            return taken;
          }
          throw createError;
        }
        if (!existing.verification_required) {
          // The first token names no customer: sign in again.
          const fresh = await checkCredentials(email, password);
          if (!fresh || fresh === "throttled") {
            throw new Error("Medusa refused the credentials it just accepted.");
          }
          return { ok: true, issued: await openSession(fresh.token, request) };
        }
        await sendVerification(email, existing.token);
        return { ok: true, issued: null };
      }
      await createCustomer(jwt);
      await sendVerification(email, jwt);
      return { ok: true, issued: null };
    },

    async confirmEmail(code) {
      try {
        await client.post("/auth/verification/confirm", {
          schema: anything,
          body: { code },
          headers: await clientHeaders(),
        });
        return true;
      } catch (error) {
        // An unknown, expired or used code; never a throttle or an outage.
        if ([400, 401, 404].some((status) => hasStatus(error, status))) {
          return false;
        }
        throw error;
      }
    },

    async requestPasswordReset(email) {
      await client.post("/auth/customer/emailpass/reset-password", {
        schema: anything,
        body: { identifier: email },
        headers: await clientHeaders(),
      });
    },

    async resetPassword({ token, email, password }) {
      // It comes from the URL and goes into a header: a JWT has only these.
      if (!/^[\w.-]{1,4096}$/.test(token)) return false;
      try {
        await client.post("/auth/customer/emailpass/update", {
          schema: anything,
          body: { email, password },
          headers: { ...(await clientHeaders()), ...bearer(token) },
        });
        return true;
      } catch (error) {
        if (hasStatus(error, 401)) return false;
        throw error;
      }
    },

    async currentAccount(token) {
      return token
        ? ((await readCustomer(client, token))?.account ?? null)
        : null;
    },

    async logOut(token) {
      if (token) await endSession(token);
    },
  };
}

/** The signed-in customer's own account, for the use cases that change it. */
export function createMedusaAccountStore(
  client: MedusaClient,
  token: string,
): CustomerAccountStore {
  const headers = sessionHeaders(token);
  let loaded: LoadedCustomer | null = null;

  async function productIdOf(slug: string): Promise<string> {
    const { products } = await client.get("/store/products", {
      schema: productIdsSchema,
      query: { handle: slug, fields: "id" },
    });
    const [product] = products;
    if (!product) throw new Error(`Medusa has no product "${slug}".`);
    return product.id;
  }

  /** Deletes, adds and edits addresses; then moves the default if needed. */
  async function saveAddresses(before: CustomerAccount, next: CustomerAccount) {
    if (
      next.addresses === before.addresses &&
      next.defaultAddressId === before.defaultAddressId
    ) {
      return;
    }
    const path = "/store/customers/me/addresses";
    const kept = new Set(next.addresses.map(({ id }) => id));
    const known = new Map(before.addresses.map((entry) => [entry.id, entry]));

    for (const { id } of before.addresses) {
      if (kept.has(id)) continue;
      await client
        .delete(`${path}/${id}`, { schema: anything, headers })
        .catch((error) => {
          // Already deleted in another tab.
          if (!hasStatus(error, 404)) throw error;
        });
    }

    let places: MedusaPlaces | undefined;
    for (const address of next.addresses) {
      const previous = known.get(address.id);
      const isDefault = address.id === next.defaultAddressId;
      const becomesDefault =
        isDefault && address.id !== before.defaultAddressId;
      if (address === previous && !becomesDefault) continue;

      const defaultFlag = becomesDefault ? { is_default_shipping: true } : {};
      if (address === previous) {
        await client.post(`${path}/${address.id}`, {
          schema: anything,
          body: defaultFlag,
          headers,
        });
        continue;
      }
      places ??= await readMedusaPlaces(client);
      const { distrito } = address.ubigeo;
      await client.post(previous ? `${path}/${address.id}` : path, {
        schema: anything,
        body: {
          address_name: address.label || null,
          first_name: next.firstName,
          last_name: next.lastName,
          address_1: address.line,
          address_2: address.reference || null,
          city: distrito.name,
          province: places.subdivisionOf(distrito.code),
          postal_code: distrito.code,
          country_code: "pe",
          ...defaultFlag,
        },
        headers,
      });
    }
  }

  return {
    async findById(id) {
      loaded = await readCustomer(client, token);
      return loaded?.account.id === id ? loaded.account : null;
    },

    /**
     * Sends what changed since `findById`: Medusa saves per resource, and a
     * change made meanwhile in another tab is not undone.
     */
    async save(account) {
      if (loaded?.account.id !== account.id) {
        throw new Error("Load the account before saving it.");
      }
      const { account: before, productIds } = loaded;
      if (
        account.firstName !== before.firstName ||
        account.lastName !== before.lastName ||
        account.phone !== before.phone
      ) {
        await client.post("/store/customers/me", {
          schema: anything,
          body: {
            first_name: account.firstName,
            last_name: account.lastName,
            phone: account.phone,
          },
          headers,
        });
      }
      await saveAddresses(before, account);
      for (const slug of before.favorites) {
        if (account.favorites.includes(slug)) continue;
        await client.delete(
          `/store/customers/me/favorites/${productIds.get(slug)}`,
          { schema: anything, headers },
        );
      }
      // Oldest first: Medusa lists the last one added on top.
      for (const slug of [...account.favorites].reverse()) {
        if (before.favorites.includes(slug)) continue;
        await client.post("/store/customers/me/favorites", {
          schema: anything,
          body: { product_id: await productIdOf(slug) },
          headers,
        });
      }
    },
  };
}
