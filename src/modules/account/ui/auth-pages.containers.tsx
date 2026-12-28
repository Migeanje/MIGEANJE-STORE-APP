import Link from "next/link";
import { redirect } from "next/navigation";
import { useId } from "react";
import { getDemoAccountHint } from "@/modules/account/infrastructure";
import { initialFormState } from "@/modules/checkout/ui/checkout-forms";
import { Button } from "@/shared/ui/atoms/button";
import { Text } from "@/shared/ui/atoms/text";
import { AuthPage } from "@/shared/ui/templates/auth-page";
import {
  AUTH_NOTICES,
  LOG_IN_COPY,
  RECOVER_COPY,
  RECOVER_NOTICES,
  REGISTER_COPY,
  RESET_PASSWORD_COPY,
  VERIFY_EMAIL_COPY,
  VERIFY_EMAIL_NOTICES,
} from "./account-copy";
import {
  ACCOUNT_PATHS,
  logInHref,
  NOTICE_PARAM,
  noticeFrom,
  RETURN_PARAM,
  registerHref,
  safeReturnPath,
} from "./account-paths";
import { loadSignedInAccount } from "./account-session";
import {
  confirmEmailAction,
  logInAction,
  recoverAction,
  registerAction,
  resetPasswordAction,
} from "./actions";
import { LogInForm } from "./log-in-form";
import { RecoverForm } from "./recover-form";
import { RegisterForm } from "./register-form";
import { ResetPasswordForm } from "./reset-password-form";

type SearchParams = Record<string, string | string[] | undefined>;

export type AuthPageContainerProps = { searchParams: SearchParams };

const linkClassName =
  "font-medium text-foreground underline underline-offset-4 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** The `?volver=` path (safe), or null when it is just the account. */
function returnPathOf(searchParams: SearchParams): string {
  return safeReturnPath(searchParams[RETURN_PARAM]);
}

/** A signed-in customer has nothing to do here: on to `returnTo`. */
async function redirectIfSignedIn(returnTo: string) {
  if (await loadSignedInAccount()) redirect(returnTo);
}

function DemoAccountHint({
  email,
  password,
}: {
  email: string;
  password: string;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-lg border border-dashed p-4"
    >
      <h2 id={headingId} className="text-body-sm font-medium text-foreground">
        {LOG_IN_COPY.demoTitle}
      </h2>
      <Text size="body-sm" tone="muted" className="text-pretty">
        Correo <span className="font-mono text-foreground">{email}</span> y
        contraseña <span className="font-mono text-foreground">{password}</span>
        : tiene pedidos, direcciones y favoritos de ejemplo.
      </Text>
    </section>
  );
}

/** Server Component: /cuenta/ingresar. */
export async function LogInPageContainer({
  searchParams,
}: AuthPageContainerProps) {
  const returnTo = returnPathOf(searchParams);
  await redirectIfSignedIn(returnTo);
  const demo = getDemoAccountHint();
  const keepReturn = returnTo === ACCOUNT_PATHS.home ? null : returnTo;

  return (
    <AuthPage
      title={LOG_IN_COPY.title}
      description={LOG_IN_COPY.description}
      notice={noticeFrom(searchParams, AUTH_NOTICES)}
      footer={
        <>
          <p>
            <Link href={ACCOUNT_PATHS.recover} className={linkClassName}>
              {LOG_IN_COPY.forgot}
            </Link>
          </p>
          <p className="text-muted-foreground">
            {LOG_IN_COPY.noAccount}{" "}
            <Link href={registerHref(keepReturn)} className={linkClassName}>
              {LOG_IN_COPY.createAccount}
            </Link>
          </p>
          {demo ? <DemoAccountHint {...demo} /> : null}
        </>
      }
    >
      <LogInForm
        action={logInAction}
        initialState={initialFormState()}
        returnTo={keepReturn}
      />
    </AuthPage>
  );
}

/** Server Component: /cuenta/registro. */
export async function RegisterPageContainer({
  searchParams,
}: AuthPageContainerProps) {
  const returnTo = returnPathOf(searchParams);
  await redirectIfSignedIn(returnTo);
  const keepReturn = returnTo === ACCOUNT_PATHS.home ? null : returnTo;

  return (
    <AuthPage
      title={REGISTER_COPY.title}
      description={REGISTER_COPY.description}
      footer={
        <p className="text-muted-foreground">
          {REGISTER_COPY.hasAccount}{" "}
          <Link href={logInHref(keepReturn)} className={linkClassName}>
            {REGISTER_COPY.logIn}
          </Link>
        </p>
      }
    >
      <RegisterForm
        action={registerAction}
        initialState={initialFormState()}
        returnTo={keepReturn}
        termsHref="/terminos"
        privacyHref="/privacidad"
      />
    </AuthPage>
  );
}

/** Server Component: /cuenta/recuperar. */
export async function RecoverPageContainer({
  searchParams,
}: AuthPageContainerProps) {
  await redirectIfSignedIn(ACCOUNT_PATHS.home);
  const sent = noticeFrom(searchParams, RECOVER_NOTICES);

  return (
    <AuthPage
      title={RECOVER_COPY.title}
      description={RECOVER_COPY.description}
      notice={
        sent ? (
          <div className="flex flex-col gap-2">
            <p>{sent}</p>
            {getDemoAccountHint() ? (
              <p className="text-muted-foreground">{RECOVER_COPY.demoNote}</p>
            ) : null}
          </div>
        ) : null
      }
      footer={
        <p>
          <Link href={ACCOUNT_PATHS.logIn} className={linkClassName}>
            {RECOVER_COPY.backToLogIn}
          </Link>
        </p>
      }
    >
      <RecoverForm action={recoverAction} initialState={initialFormState()} />
    </AuthPage>
  );
}

function textParam(searchParams: SearchParams, name: string): string {
  const value = searchParams[name];
  return typeof value === "string" ? value : "";
}

/** Server Component: /cuenta/verificar?code=, the link of the first email. */
export function VerifyEmailPageContainer({
  searchParams,
}: AuthPageContainerProps) {
  const code = textParam(searchParams, "code");
  const logInLink = (
    <Link href={ACCOUNT_PATHS.logIn} className={linkClassName}>
      {VERIFY_EMAIL_COPY.logIn}
    </Link>
  );
  if (code === "") {
    return (
      <AuthPage
        title={VERIFY_EMAIL_COPY.title}
        notice={noticeFrom(searchParams, VERIFY_EMAIL_NOTICES)}
      >
        <div className="flex flex-col gap-4">
          {searchParams[NOTICE_PARAM] ? null : (
            <Text>{VERIFY_EMAIL_COPY.invalid}</Text>
          )}
          <p>{logInLink}</p>
        </div>
      </AuthPage>
    );
  }
  return (
    <AuthPage
      title={VERIFY_EMAIL_COPY.title}
      description={VERIFY_EMAIL_COPY.description}
      notice={noticeFrom(searchParams, VERIFY_EMAIL_NOTICES)}
      footer={<p>{logInLink}</p>}
    >
      <form action={confirmEmailAction}>
        <input type="hidden" name="code" value={code} />
        <Button type="submit" size="lg" className="w-full">
          {VERIFY_EMAIL_COPY.submit}
        </Button>
      </form>
    </AuthPage>
  );
}

/** Server Component: /cuenta/restablecer?token=&email=, the reset link. */
export function ResetPasswordPageContainer({
  searchParams,
}: AuthPageContainerProps) {
  const token = textParam(searchParams, "token");
  return (
    <AuthPage
      title={RESET_PASSWORD_COPY.title}
      description={token === "" ? undefined : RESET_PASSWORD_COPY.description}
      footer={
        <p>
          <Link href={ACCOUNT_PATHS.recover} className={linkClassName}>
            {RESET_PASSWORD_COPY.requestAnother}
          </Link>
        </p>
      }
    >
      {token === "" ? (
        <Text>
          {RESET_PASSWORD_COPY.invalidLink.title}.{" "}
          {RESET_PASSWORD_COPY.invalidLink.message}
        </Text>
      ) : (
        <ResetPasswordForm
          action={resetPasswordAction}
          initialState={initialFormState()}
          token={token}
          email={textParam(searchParams, "email")}
        />
      )}
    </AuthPage>
  );
}
