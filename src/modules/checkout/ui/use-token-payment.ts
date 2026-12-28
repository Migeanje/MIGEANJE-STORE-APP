"use client";

import { unstable_rethrow } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import type { CardAuthentication } from "@/modules/checkout/domain/card-token";
import type { PaymentQuote } from "@/modules/checkout/domain/payment-quote";
import { TOKEN_PAYMENT_ERRORS } from "./checkout-copy";
import type { FormError } from "./checkout-forms";
import {
  INITIAL_TOKEN_PAYMENT,
  type TokenPayAction,
  tokenPaymentData,
} from "./token-payment";

type Options = {
  action: TokenPayAction;
  quote: PaymentQuote;
  /** Has the bank verify the token; null when it did not approve. */
  authenticate: (tokenId: string) => Promise<CardAuthentication | null>;
};

/**
 * When the answer never arrives (the connection dropped, say), the server may
 * have charged: that is a pending payment, not an error page with "Reintentar".
 */
function withoutLosingAnswers(action: TokenPayAction): TokenPayAction {
  return async (previous, data) => {
    try {
      return await action(previous, data);
    } catch (error) {
      // A redirect of the action also arrives as an error.
      unstable_rethrow(error);
      return { ...INITIAL_TOKEN_PAYMENT, pending: true };
    }
  };
}

/**
 * Posts a card token and follows the server's answer: when the bank asks to
 * verify it, `authenticate` runs in the browser and the same token goes back
 * with the result. `error` is what the error summary shows.
 */
export function useTokenPayment({ action, quote, authenticate }: Options) {
  const [state, dispatch, pending] = useActionState(
    withoutLosingAnswers(action),
    INITIAL_TOKEN_PAYMENT,
  );
  const [verifying, setVerifying] = useState(false);
  const [clientError, setClientError] = useState<FormError | null>(null);
  // The answer whose error a later submit replaced.
  const [replaced, setReplaced] = useState<typeof state | null>(null);
  // The effect must run once per answer, with the page's latest props.
  const latest = useRef({ quote, authenticate });
  latest.current = { quote, authenticate };

  function fail(error: FormError | null) {
    setClientError(error);
    setReplaced(state);
  }

  function pay(token: { tokenId: string; deviceId: string | null }) {
    setClientError(null);
    const data = tokenPaymentData(token, quote);
    startTransition(() => dispatch(data));
  }

  useEffect(() => {
    const token = state.authenticate;
    if (!token) return;
    let active = true;
    setVerifying(true);
    latest.current
      .authenticate(token.tokenId)
      .catch(() => null)
      .then((result) => {
        if (!active) return;
        setVerifying(false);
        if (!result) {
          setClientError(TOKEN_PAYMENT_ERRORS.authentication_failed);
          return;
        }
        const data = tokenPaymentData(token, latest.current.quote, result);
        startTransition(() => dispatch(data));
      });
    return () => {
      active = false;
    };
  }, [state, dispatch]);

  return {
    pay,
    /** Between the customer's click and an answer. */
    busy: pending || verifying,
    verifying,
    /** It may have been charged: offer no way to pay again. */
    pending: state.pending,
    error: clientError ?? (state === replaced ? null : state.formError),
    /** Shows this error, or none, instead of the last answer's. */
    fail,
  };
}
