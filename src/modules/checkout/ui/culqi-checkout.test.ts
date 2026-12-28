import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CHARGE = {
  publicKey: "pk_test_x",
  amount: 19990,
  email: "ana@correo.pe",
};
const PARAMETERS = {
  eci: "05",
  xid: "x",
  cavv: "c",
  protocolVersion: "2.1.0",
};

/** A fresh module each time: it remembers the scripts it loaded. */
async function load() {
  vi.resetModules();
  return import("./culqi-checkout");
}

const scripts = () => [...document.head.querySelectorAll("script")];
const initAuthentication = vi.fn(async () => {});

/** Culqi's globals, and every script loaded as soon as it is added. */
function culqiIsUp(generateDevice = async (): Promise<string | null> => "dev") {
  const opened: { token?: { id: string }; culqi?: () => void }[] = [];
  class CulqiCheckout {
    token?: { id: string };
    culqi?: () => void;
    open() {
      opened.push(this);
    }
    close() {}
  }
  vi.stubGlobal("CulqiCheckout", CulqiCheckout);
  vi.stubGlobal("Culqi3DS", {
    generateDevice,
    initAuthentication,
    reset() {},
  });
  vi.spyOn(document.head, "append").mockImplementation((script) => {
    (script as HTMLScriptElement).onload?.(new Event("load"));
  });
  return opened;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.replaceChildren();
});

describe("openCulqiCheckout", () => {
  it("gives up on scripts that never load, and loads them again next time", async () => {
    const { openCulqiCheckout } = await load();
    const callbacks = { onToken: vi.fn(), onError: vi.fn() };

    const opening = expect(
      openCulqiCheckout(CHARGE, callbacks),
    ).rejects.toThrow("could not be loaded");
    expect(scripts()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(15_000);
    await opening;
    expect(scripts()).toHaveLength(0);

    openCulqiCheckout(CHARGE, callbacks).catch(() => {});
    expect(scripts()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(15_000);
  });

  it("opens without a fingerprint that takes too long", async () => {
    const { openCulqiCheckout } = await load();
    const opened = culqiIsUp(() => new Promise(() => {}));
    const onToken = vi.fn();

    const opening = openCulqiCheckout(CHARGE, { onToken, onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(5_000);
    await opening;

    const [checkout] = opened;
    if (!checkout) throw new Error("The popup did not open");
    checkout.token = { id: "tkn_test_real" };
    checkout.culqi?.();
    expect(onToken).toHaveBeenCalledWith({
      tokenId: "tkn_test_real",
      deviceId: null,
    });
  });
});

describe("authenticateWithCulqi", () => {
  const answer = (data: unknown, origin = window.location.origin) =>
    window.dispatchEvent(new MessageEvent("message", { data, origin }));

  /** The verification under way, in a box: a promise would be awaited. */
  async function start() {
    const { authenticateWithCulqi } = await load();
    culqiIsUp();
    const result = authenticateWithCulqi(CHARGE, "tkn_test_real");
    await vi.advanceTimersByTimeAsync(0);
    return { result };
  }

  it("takes the bank's answer from this page only", async () => {
    const { result } = await start();

    answer({ error: "forged" }, "https://evil.example");
    answer({ parameters3DS: PARAMETERS });
    expect(await result).toEqual(PARAMETERS);
  });

  it.each([
    ["an error", { error: "refused" }],
    ["an answer of another shape", { parameters3DS: { eci: 5 } }],
  ])("is null after %s", async (_, data) => {
    const { result } = await start();

    answer(data);
    expect(await result).toBeNull();
  });

  it("is null when the bank takes more than five minutes", async () => {
    const { result } = await start();

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(await result).toBeNull();
  });
});
