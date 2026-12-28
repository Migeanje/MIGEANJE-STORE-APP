import { logIn } from "./log-in";
import type { AccountAuth, IssuedSession, OpenedSession } from "./ports";
import { registerCustomer } from "./register-customer";
import { getSignedInAccount, logOut } from "./sessions";

type Deps = Parameters<typeof logIn>[0];

function opened({ token, session }: IssuedSession): OpenedSession {
  return { token, expiresAt: session.expiresAt };
}

/**
 * `AccountAuth` over our own accounts, passwords and sessions (the mock).
 * It sends no email: registering signs in at once, and the pages of the
 * email links only ever see links that do not work.
 */
export function createLocalAccountAuth(deps: Deps): AccountAuth {
  return {
    async logIn(request) {
      const result = await logIn(deps, request);
      return result.ok ? { ok: true, issued: opened(result.issued) } : result;
    },
    async register(request) {
      const result = await registerCustomer(deps, request);
      return result.ok ? { ok: true, issued: opened(result.issued) } : result;
    },
    async confirmEmail() {
      return false;
    },
    async requestPasswordReset() {},
    async resetPassword() {
      return false;
    },
    currentAccount: (token, now) => getSignedInAccount(deps, token, now),
    logOut: (token) => logOut(deps.sessions, token),
  };
}
