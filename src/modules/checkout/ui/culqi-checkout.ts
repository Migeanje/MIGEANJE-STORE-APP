"use client";

import type { CardAuthentication } from "@/modules/checkout/domain/card-token";
import { cardAuthenticationSchema } from "@/modules/checkout/domain/card-token";

/*
 * Culqi's own scripts: the Custom Checkout, a popup that turns the card into
 * a token, and Culqi3DS, which has the bank verify it. Written from Culqi's
 * documentation (read on 2026-12-27) and NOT tried yet: there are no keys.
 * Check it in the sandbox before live keys (API ADR 0005, checklist).
 */

const CHECKOUT_SCRIPT = "https://js.culqi.com/checkout-js";
const THREE_DS_SCRIPT = "https://3ds.culqi.com";
const LOAD_TIMEOUT_MS = 15_000;
const FINGERPRINT_TIMEOUT_MS = 5_000;
const VERIFICATION_TIMEOUT_MS = 5 * 60_000;

type CulqiCheckout = {
  token?: { id?: string } | null;
  error?: unknown;
  culqi?: () => void;
  open(): void;
  close(): void;
};
type Culqi3DS = {
  publicKey?: string;
  settings?: unknown;
  options?: unknown;
  generateDevice(): Promise<string | null>;
  initAuthentication(tokenId: string): Promise<void>;
  reset(): void;
};
type CulqiWindow = Window & {
  CulqiCheckout?: new (publicKey: string, config: object) => CulqiCheckout;
  Culqi3DS?: Culqi3DS;
};

const loading = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  const known = loading.get(src);
  if (known) return known;
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      // Let the next click try again.
      loading.delete(src);
      reject(new Error("A payment script could not be loaded"));
    };
    // A host that stalls fires neither event.
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  loading.set(src, promise);
  return promise;
}

export type CulqiCharge = {
  publicKey: string;
  /** In céntimos. */
  amount: number;
  email: string;
};

async function load3DS({ publicKey, amount, email }: CulqiCharge) {
  await loadScript(THREE_DS_SCRIPT);
  const culqi3DS = (window as CulqiWindow).Culqi3DS;
  if (!culqi3DS) throw new Error("Culqi3DS is not available");
  culqi3DS.publicKey = publicKey;
  culqi3DS.settings = {
    charge: {
      totalAmount: amount,
      returnUrl: window.location.href,
      currency: "PEN",
    },
    card: { email },
  };
  return culqi3DS;
}

/**
 * Opens the popup. `onToken` gets the card's token. Nothing is called when
 * the customer closes it: they can press "Pagar" again. Rejects when Culqi's
 * scripts cannot be loaded.
 */
export async function openCulqiCheckout(
  charge: CulqiCharge,
  callbacks: {
    onToken: (token: { tokenId: string; deviceId: string | null }) => void;
    onError: () => void;
  },
): Promise<void> {
  const [culqi3DS] = await Promise.all([
    load3DS(charge),
    loadScript(CHECKOUT_SCRIPT),
  ]);
  const Checkout = (window as CulqiWindow).CulqiCheckout;
  if (!Checkout) throw new Error("CulqiCheckout is not available");
  culqi3DS.reset();
  await load3DS(charge);
  // Without a fingerprint the charge still works, with weaker fraud checks.
  const deviceId = await Promise.race([
    culqi3DS.generateDevice().catch(() => null),
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), FINGERPRINT_TIMEOUT_MS),
    ),
  ]);

  const checkout = new Checkout(charge.publicKey, {
    settings: {
      title: "Migeanje Store",
      currency: "PEN",
      amount: charge.amount,
    },
    client: { email: charge.email },
    options: {
      lang: "es",
      installments: false,
      modal: true,
      paymentMethods: {
        tarjeta: true,
        yape: false,
        billetera: false,
        bancaMovil: false,
        agente: false,
        cuotealo: false,
      },
    },
  });
  checkout.culqi = () => {
    const tokenId = checkout.token?.id;
    if (tokenId) {
      checkout.close();
      callbacks.onToken({ tokenId, deviceId });
    } else if (checkout.error) {
      checkout.close();
      callbacks.onError();
    }
  };
  checkout.open();
}

/** Has the bank verify the token; null when it fails or takes too long. */
export async function authenticateWithCulqi(
  charge: CulqiCharge,
  tokenId: string,
): Promise<CardAuthentication | null> {
  const culqi3DS = await load3DS(charge);
  return new Promise((resolve) => {
    const finish = (result: CardAuthentication | null) => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(result);
    };
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const { parameters3DS, error } = (event.data ?? {}) as {
        parameters3DS?: unknown;
        error?: unknown;
      };
      if (parameters3DS) {
        const parsed = cardAuthenticationSchema.safeParse(parameters3DS);
        finish(parsed.success ? parsed.data : null);
      } else if (error) {
        finish(null);
      }
    }
    const timer = setTimeout(() => finish(null), VERIFICATION_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    culqi3DS.initAuthentication(tokenId).catch(() => finish(null));
  });
}
