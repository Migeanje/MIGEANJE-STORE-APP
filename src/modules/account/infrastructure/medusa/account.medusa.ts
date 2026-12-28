import * as z from "zod";
import type {
  AccountAuth,
  CustomerAccountStore,
  LogInRequest,
  OpenedSession,
} from "@/modules/account/application/ports";
import type { CustomerAccount } from "@/modules/account/domain/customer-account";
import { sessionExpiry } from "@/modules/account/domain/session";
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
const customerSchema = z.object({
  customer: z.object({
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
        // The address book waits for GET /store/ubigeo (Engram #857).
        addresses: [],
        defaultAddressId: null,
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

  /** Medusa's answer to the credentials, or null when they are wrong. */
  async function checkCredentials(email: string, password: string) {
    try {
      return await client.post("/auth/customer/emailpass", {
        schema: signInSchema,
        body: { email, password },
        headers: await clientHeaders(),
      });
    } catch (error) {
      if (hasStatus(error, 401)) return null;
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

  async function openSession(
    jwt: string,
    { now, previousToken }: Pick<LogInRequest, "now" | "previousToken">,
  ): Promise<OpenedSession> {
    let response: Response | undefined;
    await client.post("/auth/session", {
      schema: anything,
      body: {},
      headers: bearer(jwt),
      onResponse: (answer) => {
        response = answer;
      },
    });
    const token = sessionTokenOf(response);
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
      if (answer.verification_required) {
        await sendVerification(email, answer.token);
        return { ok: false, reason: "email_unverified" };
      }
      return { ok: true, issued: await openSession(answer.token, request) };
    },

    async register({ clientKeys, email, password, ...person }) {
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
        // before creating the customer, the same password finishes it.
        const taken = { ok: false, reason: "email_taken" } as const;
        recordFailure(clientKeys);
        const existing = await checkCredentials(email, password);
        if (!existing?.verification_required) return taken;
        try {
          await createCustomer(existing.token);
        } catch (createError) {
          // 422: the customer exists, only the email is not confirmed yet.
          if (hasStatus(createError, 422)) return taken;
          throw createError;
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
        });
        return true;
      } catch (error) {
        if (error instanceof MedusaRequestError && error.status < 500) {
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
          headers: bearer(token),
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
