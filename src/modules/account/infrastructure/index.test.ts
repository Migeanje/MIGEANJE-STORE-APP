// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_ACCOUNT } from "./fixtures/demo-account";
import {
  getAccountAuth,
  getAccountStore,
  getCustomerAccounts,
  getDemoAccountHint,
  getLoginAttempts,
  getPasswordHasher,
  getSessionStore,
} from "./index";

vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("account composition root", () => {
  it("keeps one mock store per process, seeded with the demo account", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");

    expect(getCustomerAccounts()).toBe(getCustomerAccounts());
    expect(getSessionStore()).toBe(getSessionStore());
    expect(await getCustomerAccounts().findById(DEMO_ACCOUNT.id)).toEqual(
      DEMO_ACCOUNT,
    );
    expect(
      (await getCustomerAccounts().findCredentials(DEMO_ACCOUNT.email))
        ?.accountId,
    ).toBe(DEMO_ACCOUNT.id);
  });

  it("hints the demo account only for mock data", () => {
    vi.stubEnv("DATA_SOURCE", "mock");
    expect(getDemoAccountHint()).toEqual({
      email: "demo@migeanje.pe",
      password: "Demo-2026!",
    });

    vi.stubEnv("DATA_SOURCE", "medusa");
    expect(getDemoAccountHint()).toBeNull();
  });

  it("builds the Medusa adapters for DATA_SOURCE=medusa, without calling it", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("DATA_SOURCE", "medusa");
    vi.stubEnv("MEDUSA_BACKEND_URL", "http://medusa.test");
    vi.stubEnv("MEDUSA_PUBLISHABLE_KEY", "pk_test");

    expect(getAccountAuth()).toHaveProperty("logIn");
    expect(getAccountStore("token")).not.toBe(getCustomerAccounts());
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("signs in and changes our own accounts with mock data", async () => {
    vi.stubEnv("DATA_SOURCE", "mock");

    expect(getAccountStore("token")).toBe(getCustomerAccounts());
    expect(await getAccountAuth().currentAccount(null, new Date())).toBeNull();
    expect(await getAccountAuth().confirmEmail("code")).toBe(false);
  });

  it("hashes with scrypt", async () => {
    expect((await getPasswordHasher().hash("Demo-2026!")).algorithm).toBe(
      "scrypt",
    );
  });

  it("pauses a client after 10 failed sign-ins", () => {
    const attempts = getLoginAttempts();
    expect(attempts).toBe(getLoginAttempts());
    const key = `browser:${crypto.randomUUID()}`;
    for (let n = 0; n < 9; n += 1) attempts.recordFailure(key);
    expect(attempts.isBlocked(key)).toBe(false);
    attempts.recordFailure(key);
    expect(attempts.isBlocked(key)).toBe(true);
  });
});
