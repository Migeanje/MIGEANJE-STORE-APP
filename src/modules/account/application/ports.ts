import type { PasswordHash } from "@/modules/account/domain/credentials";
import type { CustomerAccount } from "@/modules/account/domain/customer-account";
import type { Session } from "@/modules/account/domain/session";

/** What signing in needs from an account: who it is and its password hash. */
export type AccountCredentials = { accountId: string; password: PasswordHash };

/** Port: what the use cases that change a signed-in account need. */
export interface CustomerAccountStore {
  findById(id: string): Promise<CustomerAccount | null>;
  /** Saves changes to the account `findById` gave; its email never changes. */
  save(account: CustomerAccount): Promise<void>;
}

/** An open session: the cookie value and when it ends (ISO date-time). */
export type OpenedSession = { token: string; expiresAt: string };

export type LogInRequest = {
  /** Every key the limiter counts for this client (at least one). */
  clientKeys: readonly string[];
  /** Normalized (lowercase). */
  email: string;
  password: string;
  now: Date;
  /** This browser's current session token, ended on success (rotation). */
  previousToken: string | null;
};

export type RegisterRequest = LogInRequest & {
  firstName: string;
  lastName: string;
  phone: string | null;
};

/**
 * Port: signing in and out, registering and the email links. The mock runs
 * our own use cases (`createLocalAccountAuth`); Medusa does it all itself.
 */
export interface AccountAuth {
  logIn(request: LogInRequest): Promise<
    | { ok: true; issued: OpenedSession }
    | {
        ok: false;
        reason:
          | "invalid_credentials"
          | "too_many_attempts"
          /** Right password; a new confirmation link was requested. */
          | "email_unverified"
          /** Right password, but registering stopped halfway: do it again. */
          | "registration_incomplete";
      }
  >;
  register(request: RegisterRequest): Promise<
    /** Without a session the customer confirms the email first. */
    | { ok: true; issued: OpenedSession | null }
    | { ok: false; reason: "email_taken" | "too_many_attempts" }
  >;
  /** False for a code that is unknown, expired or used; throws otherwise. */
  confirmEmail(code: string): Promise<boolean>;
  /** Emails a reset link if the account exists; never says whether it does. */
  requestPasswordReset(email: string): Promise<void>;
  /** False for a token that is unknown, expired or used. */
  resetPassword(change: {
    token: string;
    email: string;
    password: string;
  }): Promise<boolean>;
  /** The account of an active session, or null. */
  currentAccount(
    token: string | null,
    now: Date,
  ): Promise<CustomerAccount | null>;
  logOut(token: string | null): Promise<void>;
}

/**
 * Port: our own customer accounts (in memory for `DATA_SOURCE=mock`; Medusa
 * has no adapter: it checks passwords itself). Emails are normalized
 * (lowercase) by the callers.
 */
export interface CustomerAccountRepository extends CustomerAccountStore {
  /**
   * Adds a new account with its password hash in one step: "email_taken"
   * (and nothing stored) when the email already has an account.
   */
  create(
    account: CustomerAccount,
    password: PasswordHash,
  ): Promise<"created" | "email_taken">;
  findCredentials(email: string): Promise<AccountCredentials | null>;
}

/** Port: one-way password hashing (scrypt). */
export interface PasswordHasher {
  hash(password: string): Promise<PasswordHash>;
  /**
   * Whether the password matches, compared in constant time. With a null
   * hash (an unknown email) it does the same work and answers false, so the
   * response time does not tell whether an account exists.
   */
  verify(password: string, hash: PasswordHash | null): Promise<boolean>;
}

/** A new session and the secret token that opens it (the cookie value). */
export type IssuedSession = { token: string; session: Session };

/** Port: signed-in sessions, found by their secret token. */
export interface SessionStore {
  create(customerId: string, now: Date): Promise<IssuedSession>;
  /** The active session of a token; null when unknown or expired. */
  find(token: string, now: Date): Promise<Session | null>;
  /** Ends a session (nothing happens for an unknown token). */
  revoke(token: string): Promise<void>;
}
