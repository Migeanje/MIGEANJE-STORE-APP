import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { TOKEN_PAYMENT_ERRORS } from "./checkout-copy";
import { INITIAL_TOKEN_PAYMENT, type TokenPayAction } from "./token-payment";
import { TokenPaymentForm } from "./token-payment-form";

// Stand in for `payWithTokenAction`: the token says what to answer.
const answer: TokenPayAction = async (_, data) => {
  const token = String(data.get("cardToken"));
  return token.includes("unsure")
    ? { ...INITIAL_TOKEN_PAYMENT, pending: true }
    : { ...INITIAL_TOKEN_PAYMENT, formError: TOKEN_PAYMENT_ERRORS.declined };
};

const meta = {
  title: "Checkout/TokenPaymentForm",
  component: TokenPaymentForm,
  tags: ["autodocs"],
  args: {
    action: answer,
    tokenization: { provider: "simulated" },
    quote: { total: 19990, fingerprint: "1a2b3c4d" },
    email: "demo@migeanje.pe",
    termsHref: "/terminos",
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "The payment step when the card becomes a token in the browser: only the token is posted. Simulated (test cards) or through Culqi's Custom Checkout popup. A payment nobody can confirm yet replaces the form with a notice. Here the action declines every card, and the uncertain test card shows the notice.",
      },
    },
  },
} satisfies Meta<typeof TokenPaymentForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Simulated: Story = {};

export const Culqi: Story = {
  name: "Culqi's Custom Checkout",
  args: { tokenization: { provider: "culqi", publicKey: "pk_test_story" } },
};
