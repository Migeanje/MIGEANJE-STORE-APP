"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getCart } from "@/modules/cart/application/get-cart";
import {
  getCartRepository,
  getProductLookup,
} from "@/modules/cart/infrastructure";
import {
  clearCartId,
  readCartId,
} from "@/modules/cart/infrastructure/cart-cookie";
import { CART_PATH } from "@/modules/cart/ui/cart-paths";
import { getCheckoutDraft } from "@/modules/checkout/application/get-checkout-draft";
import {
  getCheckoutDraftRepository,
  getShippingRates,
} from "@/modules/checkout/infrastructure";
import { TOKEN_PAYMENT_ERRORS } from "@/modules/checkout/ui/checkout-copy";
import {
  type FormError,
  readPaymentQuote,
} from "@/modules/checkout/ui/checkout-forms";
import { CHECKOUT_STEP_PATHS } from "@/modules/checkout/ui/checkout-paths";
import {
  readCardToken,
  type TokenPaymentState,
} from "@/modules/checkout/ui/token-payment";
import {
  type PayCartResult,
  payCart,
} from "@/modules/orders/application/pay-cart";
import { getCheckoutPayments } from "@/modules/orders/infrastructure";
import { writeOrderAccess } from "@/modules/orders/infrastructure/order-access-cookie";
import {
  isPaymentUncertain,
  rememberUncertainPayment,
} from "@/modules/orders/infrastructure/pending-payment-cookie";
import { features } from "@/shared/config/features";
import { cartChangedError } from "./order-copy";
import { orderConfirmationPath } from "./order-paths";
import { resumePlacedOrder } from "./resume-order";

function failed(formError: FormError): TokenPaymentState {
  return { formError, authenticate: null, pending: false };
}

const PENDING: TokenPaymentState = {
  formError: null,
  authenticate: null,
  pending: true,
};

/**
 * Pays this browser's cart with a card token (the checkout's
 * `TokenPayAction`). No card data ever gets here: only the token, which is
 * single-use, goes to the backend and is never logged.
 */
export async function payWithTokenAction(
  _previous: TokenPaymentState,
  formData: FormData,
): Promise<TokenPaymentState> {
  const token = readCardToken(formData);
  if (!token) return failed(TOKEN_PAYMENT_ERRORS.try_again);

  const cartId = await readCartId();
  if (cartId && (await isPaymentUncertain(cartId))) return PENDING;

  let result: PayCartResult;
  try {
    const carts = getCartRepository();
    const cart = await getCart(carts, cartId);
    const [draft, rates] = await Promise.all([
      getCheckoutDraft(getCheckoutDraftRepository(), cart?.id),
      getShippingRates(),
    ]);
    result = await payCart(
      { payments: getCheckoutPayments(), carts, products: getProductLookup() },
      {
        cart,
        draft,
        token,
        expected: readPaymentQuote(formData),
        rates,
        facturaEnabled: features.factura,
      },
    );
  } catch (error) {
    // payCart only throws before a charge, so trying again is safe.
    console.error(
      "Paying a cart failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return failed(TOKEN_PAYMENT_ERRORS.try_again);
  }

  switch (result.kind) {
    case "placed":
      await writeOrderAccess({
        number: result.number,
        accessToken: result.orderId,
      });
      await clearCartId();
      redirect(orderConfirmationPath(result.number));
      break;
    case "authenticate":
      return {
        formError: null,
        authenticate: { tokenId: token.tokenId, deviceId: token.deviceId },
        pending: false,
      };
    case "pending":
      if (cartId) await rememberUncertainPayment(cartId);
      return PENDING;
    case "empty_cart":
      // Another tab, or this one before a reload, may have paid it already.
      {
        const path = await resumePlacedOrder().catch((error: unknown) => {
          console.error(
            "Resuming a paid cart failed:",
            error instanceof Error ? error.message : "unknown error",
          );
          return undefined;
        });
        if (path === undefined) return PENDING;
        redirect(path ?? CART_PATH);
      }
      break;
    case "incomplete_checkout":
      redirect(CHECKOUT_STEP_PATHS[result.step]);
      break;
    case "receipt_required":
      redirect(CHECKOUT_STEP_PATHS.receipt);
      break;
    case "cart_changed":
      // The page re-renders with the cart and "Pagar S/ X" as they are now.
      refresh();
      return failed(cartChangedError(result.changes));
    case "stock_changed":
      refresh();
      return failed(TOKEN_PAYMENT_ERRORS.stock_changed);
    case "too_many_attempts":
      return failed(TOKEN_PAYMENT_ERRORS.too_many_attempts);
    case "declined":
      return failed(TOKEN_PAYMENT_ERRORS[result.reason]);
    case "refused":
      return failed(TOKEN_PAYMENT_ERRORS.try_again);
  }
}
