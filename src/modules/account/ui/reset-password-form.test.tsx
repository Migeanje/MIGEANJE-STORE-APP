import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { initialFormState } from "@/modules/checkout/ui/checkout-forms";
import { expectNoAxeViolations } from "@/test/a11y";
import { RESET_PASSWORD_COPY } from "./account-copy";
import {
  type ResetPasswordAction,
  ResetPasswordForm,
} from "./reset-password-form";

function renderForm(initialState = initialFormState()) {
  const action = vi.fn<ResetPasswordAction>(async (state) => state);
  const view = render(
    <ResetPasswordForm
      action={action}
      initialState={initialState}
      token="jwt"
      email="ana@correo.pe"
    />,
  );
  return { action, user: userEvent.setup(), ...view };
}

const passwordField = () => screen.getByLabelText(/Nueva contraseña/);
const submit = () => screen.getByRole("button", { name: "Guardar contraseña" });

describe("ResetPasswordForm", () => {
  it("posts the new password with the link's token and email", async () => {
    const { action, user, container } = renderForm();

    expect(passwordField()).toHaveAttribute("autocomplete", "new-password");
    await expectNoAxeViolations(container);
    await user.type(passwordField(), "Nueva-2026");
    await user.click(submit());

    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(action.mock.calls[0]?.[1] as FormData)).toEqual({
      password: "Nueva-2026",
      token: "jwt",
      email: "ana@correo.pe",
    });
  });

  it("checks the password rules before posting", async () => {
    const { action, user } = renderForm();

    await user.type(passwordField(), "corta");
    await user.click(submit());

    const summary = await screen.findByRole("region", {
      name: "Revisa estos datos",
    });
    expect(summary).toHaveTextContent("al menos un número");
    expect(action).not.toHaveBeenCalled();
  });

  it("says when the link no longer works", async () => {
    const { container } = renderForm({
      ...initialFormState(),
      formError: RESET_PASSWORD_COPY.invalidLink,
      attempt: 1,
    });

    expect(
      screen.getByRole("region", { name: "Este enlace ya no sirve" }),
    ).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });
});
