import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { initialFormState } from "@/modules/checkout/ui/checkout-forms";
import { RESET_PASSWORD_COPY } from "./account-copy";
import {
  type ResetPasswordAction,
  ResetPasswordForm,
} from "./reset-password-form";

// Stands in for `resetPasswordAction`: always a link that expired.
const expired: ResetPasswordAction = async (state) => ({
  values: {},
  errors: {},
  formError: RESET_PASSWORD_COPY.invalidLink,
  attempt: state.attempt + 1,
});

const meta = {
  title: "Account/ResetPasswordForm",
  component: ResetPasswordForm,
  tags: ["autodocs"],
  args: {
    action: expired,
    initialState: initialFormState(),
    token: "token",
    email: "demo@migeanje.pe",
  },
  decorators: [
    (Story) => (
      <div className="max-w-md rounded-lg border bg-card p-6">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "New password at /cuenta/restablecer, opened from the reset email. The token and the email travel in hidden fields; the password is never sent back. Works without JavaScript. Here the action always answers that the link expired.",
      },
    },
  },
} satisfies Meta<typeof ResetPasswordForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const ExpiredLink: Story = {
  name: "Server answer: the link expired",
  args: {
    initialState: {
      values: {},
      errors: {},
      formError: RESET_PASSWORD_COPY.invalidLink,
      attempt: 1,
    },
  },
};
