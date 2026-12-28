"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Resolver, useForm } from "react-hook-form";
import {
  normalizeCardNumber,
  type PaymentCard,
} from "@/modules/checkout/domain/payment-card";
import type { PaymentQuote } from "@/modules/checkout/domain/payment-quote";
import { formatPEN } from "@/shared/lib/money";
import { useHydrated } from "@/shared/lib/use-hydrated";
import { Button } from "@/shared/ui/atoms/button";
import { Text } from "@/shared/ui/atoms/text";
import { CheckboxField } from "@/shared/ui/molecules/checkbox-field";
import {
  ErrorSummary,
  type ErrorSummaryItem,
} from "@/shared/ui/molecules/error-summary";
import { CardPaymentFields } from "@/shared/ui/organisms/card-payment-fields";
import {
  ERROR_SUMMARY_TITLE,
  PAYMENT_MESSAGES,
  TOKEN_PAYMENT_COPY,
  TOKEN_PAYMENT_ERRORS,
} from "./checkout-copy";
import {
  type FormError,
  PAYMENT_FIELDS,
  type PaymentField,
  type PaymentFormValues,
  paymentFormSchema,
} from "./checkout-forms";
import { authenticateWithCulqi, openCulqiCheckout } from "./culqi-checkout";
import { PaymentPendingNotice } from "./payment-pending-notice";
import {
  authenticateTestCard,
  TEST_CARDS,
  tokenizeTestCard,
} from "./simulated-card";
import type { CardTokenization, TokenPayAction } from "./token-payment";
import { useTokenPayment } from "./use-token-payment";

export type TokenPaymentFormProps = {
  /** The orders module's `payWithTokenAction`. */
  action: TokenPayAction;
  tokenization: CardTokenization;
  quote: PaymentQuote;
  /** The receipt email, which Culqi needs too. */
  email: string;
  termsHref: string;
};

const ID_PREFIX = "pago";
const FIELD_IDS: Record<PaymentField, string> = {
  cardNumber: `${ID_PREFIX}-number`,
  cardExpiry: `${ID_PREFIX}-expiry`,
  cardCvv: `${ID_PREFIX}-cvv`,
  cardHolder: `${ID_PREFIX}-holder`,
  acceptTerms: `${ID_PREFIX}-terms`,
};

/**
 * Step 3 with a real backend. The card becomes a single-use token in the
 * browser and only the token is posted: card data never reaches our server,
 * so this step needs JavaScript (and says so).
 */
export function TokenPaymentForm({
  tokenization,
  ...props
}: TokenPaymentFormProps) {
  return (
    <>
      <noscript>
        <Text>{TOKEN_PAYMENT_COPY.needsJavaScript}</Text>
      </noscript>
      {tokenization.provider === "simulated" ? (
        <SimulatedForm {...props} />
      ) : (
        <CulqiForm {...props} publicKey={tokenization.publicKey} />
      )}
    </>
  );
}

/** The summary of a failed attempt, focused every time a new one fails. */
function PaymentErrors({
  error,
  items = [],
  attempt = 0,
}: {
  error: FormError | null;
  items?: ErrorSummaryItem[];
  /** Grows with every submit the client refused. */
  attempt?: number;
}) {
  const ref = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks for the focus again with the same messages.
  useEffect(() => {
    ref.current?.focus();
  }, [error, attempt]);
  return (
    <ErrorSummary
      ref={ref}
      title={error?.title ?? ERROR_SUMMARY_TITLE}
      headingLevel={3}
      message={
        error ? (
          <div className="flex flex-col gap-2">
            <p className="text-pretty">{error.message}</p>
            {error.details && error.details.length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {error.details.map((detail) => (
                  <li key={detail}>{detail}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : undefined
      }
      items={items}
    />
  );
}

function PayButton({
  total,
  busy,
  verifying,
}: {
  total: number;
  busy: boolean;
  verifying: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Button
        type="submit"
        size="lg"
        loading={busy}
        className="w-full sm:w-auto sm:self-start"
      >
        Pagar {formatPEN(total)}
      </Button>
      <p role="status" className="text-body-sm text-muted-foreground">
        {verifying
          ? TOKEN_PAYMENT_COPY.verifying
          : busy
            ? TOKEN_PAYMENT_COPY.paying
            : null}
      </p>
    </div>
  );
}

type FormProps = Omit<TokenPaymentFormProps, "tokenization">;

const paymentResolver = ((values, context, options) =>
  zodResolver(paymentFormSchema(new Date()))(
    values,
    context,
    options as never,
  )) as Resolver<PaymentFormValues, unknown, PaymentCard>;

function SimulatedForm({ action, quote, termsHref }: FormProps) {
  const hydrated = useHydrated();
  const payment = useTokenPayment({
    action,
    quote,
    authenticate: async () => authenticateTestCard(),
  });
  const { register, handleSubmit, formState } = useForm<
    PaymentFormValues,
    unknown,
    PaymentCard
  >({ resolver: paymentResolver, mode: "onTouched", shouldFocusError: false });
  const [refused, setRefused] = useState(0);

  if (payment.pending) return <PaymentPendingNotice />;

  const errors = Object.fromEntries(
    PAYMENT_FIELDS.map((field) => [field, formState.errors[field]?.message]),
  ) as Partial<Record<PaymentField, string>>;
  const items = PAYMENT_FIELDS.flatMap((field) => {
    const message = errors[field];
    return message ? [{ fieldId: FIELD_IDS[field], message }] : [];
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Never the browser's own post: these fields hold a card.
    event.preventDefault();
    void handleSubmit(
      (card) => {
        const tokenId = tokenizeTestCard(normalizeCardNumber(card.number));
        if (tokenId) payment.pay({ tokenId, deviceId: null });
        else payment.fail({ ...TOKEN_PAYMENT_ERRORS.not_a_test_card });
      },
      () => {
        payment.fail(null);
        setRefused((count) => count + 1);
      },
    )(event);
  }

  return (
    // POST, so that not even a broken page could put a card in the address.
    <form
      method="post"
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-8"
    >
      <PaymentErrors error={payment.error} items={items} attempt={refused} />
      <CardPaymentFields
        idPrefix={ID_PREFIX}
        termsHref={termsHref}
        testCards={TEST_CARDS}
        // Without JavaScript nothing can be typed, so nothing can be posted.
        disabled={!hydrated || payment.busy}
        errors={{
          number: errors.cardNumber,
          expiry: errors.cardExpiry,
          cvv: errors.cardCvv,
          holder: errors.cardHolder,
          terms: errors.acceptTerms,
        }}
        inputProps={{
          number: register("cardNumber"),
          expiry: register("cardExpiry"),
          cvv: register("cardCvv"),
          holder: register("cardHolder"),
          terms: register("acceptTerms"),
        }}
      />
      <PayButton
        total={quote.total}
        busy={payment.busy}
        verifying={payment.verifying}
      />
    </form>
  );
}

function CulqiForm({
  action,
  quote,
  email,
  termsHref,
  publicKey,
}: FormProps & { publicKey: string }) {
  const charge = { publicKey, amount: quote.total, email };
  const payment = useTokenPayment({
    action,
    quote,
    authenticate: (tokenId) => authenticateWithCulqi(charge, tokenId),
  });
  const hydrated = useHydrated();
  const [opening, setOpening] = useState(false);
  const [termsError, setTermsError] = useState<string>();
  const [refused, setRefused] = useState(0);

  if (payment.pending) return <PaymentPendingNotice />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    payment.fail(null);
    if (!new FormData(event.currentTarget).has("acceptTerms")) {
      setTermsError(PAYMENT_MESSAGES.termsRequired);
      setRefused((count) => count + 1);
      return;
    }
    setTermsError(undefined);
    setOpening(true);
    try {
      await openCulqiCheckout(charge, {
        onToken: payment.pay,
        onError: () => payment.fail(TOKEN_PAYMENT_ERRORS.check_card),
      });
    } catch {
      payment.fail(TOKEN_PAYMENT_ERRORS.unavailable);
    } finally {
      setOpening(false);
    }
  }

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-8"
    >
      <PaymentErrors
        error={payment.error}
        items={
          termsError
            ? [{ fieldId: FIELD_IDS.acceptTerms, message: termsError }]
            : []
        }
        attempt={refused}
      />
      <Text>{TOKEN_PAYMENT_COPY.culqi}</Text>
      <CheckboxField
        id={FIELD_IDS.acceptTerms}
        name="acceptTerms"
        value="si"
        required
        disabled={!hydrated}
        error={termsError}
        label={
          <>
            Acepto los{" "}
            <Link href={termsHref} className="underline underline-offset-4">
              términos y condiciones
            </Link>
          </>
        }
      />
      <PayButton
        total={quote.total}
        busy={payment.busy || opening || !hydrated}
        verifying={payment.verifying}
      />
    </form>
  );
}
