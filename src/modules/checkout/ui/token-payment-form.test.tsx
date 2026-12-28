import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoAxeViolations } from "@/test/a11y";
import { TOKEN_PAYMENT_ERRORS } from "./checkout-copy";
import { openCulqiCheckout } from "./culqi-checkout";
import {
  INITIAL_TOKEN_PAYMENT,
  type TokenPayAction,
  type TokenPaymentState,
} from "./token-payment";
import { TokenPaymentForm } from "./token-payment-form";

vi.mock("./culqi-checkout", () => ({
  openCulqiCheckout: vi.fn(),
  authenticateWithCulqi: vi.fn(),
}));

const APPROVED = "4111 1111 1111 1111";

function renderForm({
  answers = [],
  provider = "simulated",
}: {
  answers?: Partial<TokenPaymentState>[];
  provider?: "simulated" | "culqi";
} = {}) {
  const posted: Record<string, FormDataEntryValue>[] = [];
  const action = vi.fn<TokenPayAction>(async (_, data) => {
    posted.push(Object.fromEntries(data));
    return { ...INITIAL_TOKEN_PAYMENT, ...answers.shift() };
  });
  const view = render(
    <TokenPaymentForm
      action={action}
      tokenization={
        provider === "culqi"
          ? { provider, publicKey: "pk_test_x" }
          : { provider }
      }
      quote={{ total: 19990, fingerprint: "1a2b3c4d" }}
      email="ana@correo.pe"
      termsHref="/terminos"
    />,
  );
  return { action, posted, user: userEvent.setup(), ...view };
}

const payButton = () => screen.getByRole("button", { name: /Pagar/ });

async function pay(user: ReturnType<typeof userEvent.setup>, number: string) {
  await user.type(screen.getByLabelText(/Número de tarjeta/), number);
  await user.type(screen.getByLabelText(/Vencimiento/), "12/30");
  await user.type(screen.getByLabelText(/CVV/), "123");
  await user.type(screen.getByLabelText(/Nombre en la tarjeta/), "Ana Perez");
  await user.click(screen.getByRole("checkbox", { name: /Acepto/ }));
  await user.click(payButton());
}

afterEach(() => {
  vi.mocked(openCulqiCheckout).mockReset();
});

describe("TokenPaymentForm, simulated", () => {
  it("posts a token and nothing of the card", async () => {
    const { user, posted, container } = renderForm();
    await expectNoAxeViolations(container);

    await pay(user, APPROVED);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({
      cardToken: expect.stringMatching(/^tkn_test_approv\w{10}$/),
      cardDevice: "",
      cardAuthentication: "",
      acceptTerms: "si",
      expectedTotal: "19990",
      quoteFingerprint: "1a2b3c4d",
    });
    const sent = JSON.stringify(posted);
    for (const secret of ["4111", "12/30", '"123"', "Ana Perez"]) {
      expect(sent).not.toContain(secret);
    }
  });

  it("checks the card before making a token and focuses the summary", async () => {
    const { user, action } = renderForm();

    await user.click(payButton());

    const summary = await screen.findByRole("region", {
      name: "Revisa estos datos",
    });
    await waitFor(() => expect(summary).toHaveFocus());
    expect(action).not.toHaveBeenCalled();
  });

  it("accepts only test cards", async () => {
    const { user, action } = renderForm();

    await pay(user, "5555 5555 5555 4444");

    expect(
      await screen.findByText(TOKEN_PAYMENT_ERRORS.not_a_test_card.message),
    ).toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  it("shows a decline and lets the customer try another card", async () => {
    const { user, container } = renderForm({
      answers: [{ formError: TOKEN_PAYMENT_ERRORS.declined }],
    });

    await pay(user, "4000 0000 0000 0002");

    const summary = await screen.findByRole("region", {
      name: "No pudimos procesar el pago",
    });
    await waitFor(() => expect(summary).toHaveFocus());
    expect(payButton()).toBeEnabled();
    await expectNoAxeViolations(container);
  });

  it("has the bank verify the token and sends the same one again", async () => {
    const { user, posted } = renderForm({
      answers: [
        {
          authenticate: {
            tokenId: "tkn_test_review0000000000",
            deviceId: null,
          },
        },
      ],
    });

    await pay(user, "4000 0027 6000 3184");

    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]?.cardToken).toBe("tkn_test_review0000000000");
    expect(JSON.parse(String(posted[1]?.cardAuthentication))).toMatchObject({
      eci: "05",
    });
  });

  it("removes the way to pay while the payment is uncertain", async () => {
    const { user, container } = renderForm({ answers: [{ pending: true }] });

    await pay(user, "4000 0000 0000 0119");

    expect(
      await screen.findByRole("region", { name: "Ya registramos un pago" }),
    ).toHaveTextContent("No vuelvas a pagar");
    expect(screen.queryByRole("button", { name: /Pagar/ })).toBeNull();
    await expectNoAxeViolations(container);
  });
});

describe("TokenPaymentForm, after a server answer", () => {
  it("drops an old decline when the next submit has errors of its own", async () => {
    const { user } = renderForm({
      answers: [{ formError: TOKEN_PAYMENT_ERRORS.declined }],
    });
    await pay(user, "4000 0000 0000 0002");
    await screen.findByText(TOKEN_PAYMENT_ERRORS.declined.message);

    await user.clear(screen.getByLabelText(/CVV/));
    await user.click(payButton());

    await screen.findByRole("region", { name: "Revisa estos datos" });
    expect(
      screen.queryByText(TOKEN_PAYMENT_ERRORS.declined.message),
    ).toBeNull();
  });

  it("offers no way to pay again when the answer never arrives", async () => {
    const { user, action } = renderForm();
    action.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await pay(user, APPROVED);

    expect(
      await screen.findByRole("region", { name: "Ya registramos un pago" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pagar/ })).toBeNull();
  });
});

describe("TokenPaymentForm, Culqi", () => {
  it("has no card field of ours and asks for the terms first", async () => {
    const { user, container } = renderForm({ provider: "culqi" });

    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(payButton());
    expect(
      await screen.findByRole("region", { name: "Revisa estos datos" }),
    ).toHaveTextContent("Acepta los términos");
    expect(openCulqiCheckout).not.toHaveBeenCalled();
    await expectNoAxeViolations(container);
  });

  it("opens Culqi with the total and posts its token", async () => {
    vi.mocked(openCulqiCheckout).mockImplementation(async (_, { onToken }) => {
      onToken({ tokenId: "tkn_test_real", deviceId: "device" });
    });
    const { user, posted } = renderForm({ provider: "culqi" });

    await user.click(screen.getByRole("checkbox"));
    await user.click(payButton());

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(vi.mocked(openCulqiCheckout).mock.calls[0]?.[0]).toEqual({
      publicKey: "pk_test_x",
      amount: 19990,
      email: "ana@correo.pe",
    });
    expect(posted[0]).toMatchObject({
      cardToken: "tkn_test_real",
      cardDevice: "device",
    });
  });

  it("says when Culqi cannot be opened", async () => {
    vi.mocked(openCulqiCheckout).mockRejectedValue(new Error("blocked"));
    const { user } = renderForm({ provider: "culqi" });

    await user.click(screen.getByRole("checkbox"));
    await user.click(payButton());

    expect(
      await screen.findByText(TOKEN_PAYMENT_ERRORS.unavailable.message),
    ).toBeInTheDocument();
    expect(payButton()).toBeEnabled();
  });
});
