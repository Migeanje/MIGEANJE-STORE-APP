"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ERROR_SUMMARY_TITLE } from "@/modules/checkout/ui/checkout-copy";
import { useCheckoutForm } from "@/modules/checkout/ui/use-checkout-form";
import { Button } from "@/shared/ui/atoms/button";
import { Input } from "@/shared/ui/atoms/input";
import { ErrorSummary } from "@/shared/ui/molecules/error-summary";
import { FormField } from "@/shared/ui/molecules/form-field";
import { PASSWORD_HINT, RESET_PASSWORD_COPY } from "./account-copy";
import {
  RESET_PASSWORD_FIELDS,
  type ResetPasswordField,
  type ResetPasswordFormState,
  resetPasswordFormSchema,
} from "./account-forms";

/** `resetPasswordAction` (fields `password`, `token` and `email`). */
export type ResetPasswordAction = (
  state: ResetPasswordFormState,
  formData: FormData,
) => Promise<ResetPasswordFormState>;

export type ResetPasswordFormProps = {
  action: ResetPasswordAction;
  initialState: ResetPasswordFormState;
  /** The single-use token of the emailed link. */
  token: string;
  /** The account's email, from the link: password managers need it. */
  email: string;
};

const FIELD_IDS: Record<ResetPasswordField, string> = {
  password: "restablecer-contrasena",
};

const resetPasswordResolver = zodResolver(resetPasswordFormSchema);

/** A new password, from the link of the reset email. Works without JavaScript. */
export function ResetPasswordForm({
  action,
  initialState,
  token,
  email,
}: ResetPasswordFormProps) {
  const {
    form,
    state,
    pending,
    formAction,
    formRef,
    summaryRef,
    onSubmit,
    errors,
    summaryItems,
  } = useCheckoutForm({
    action,
    initialState,
    resolver: resetPasswordResolver,
    fields: RESET_PASSWORD_FIELDS,
    fieldIds: FIELD_IDS,
  });

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={onSubmit}
      noValidate
      aria-label={RESET_PASSWORD_COPY.title}
      className="flex flex-col gap-6"
    >
      <input type="hidden" name="token" value={token} />
      {/* Hidden but not type="hidden", so password managers pair it. */}
      <input
        type="text"
        name="email"
        value={email}
        autoComplete="username"
        readOnly
        hidden
      />
      <ErrorSummary
        ref={summaryRef}
        title={state.formError?.title ?? ERROR_SUMMARY_TITLE}
        message={state.formError?.message}
        items={summaryItems}
      />
      <FormField
        label={RESET_PASSWORD_COPY.passwordLabel}
        required
        controlId={FIELD_IDS.password}
        hint={PASSWORD_HINT}
        error={errors.password}
      >
        {(control) => (
          <Input
            {...form.register("password")}
            {...control}
            type="password"
            autoComplete="new-password"
            maxLength={1024}
          />
        )}
      </FormField>
      <Button type="submit" size="lg" loading={pending} className="w-full">
        {RESET_PASSWORD_COPY.submit}
      </Button>
    </form>
  );
}
