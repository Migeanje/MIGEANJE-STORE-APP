import type { Metadata } from "next";
import { ResetPasswordPageContainer } from "@/modules/account/ui/auth-pages.containers";

export const metadata: Metadata = {
  title: "Nueva contraseña",
  robots: { index: false },
  // The URL carries a single-use token: never send it to another site.
  referrer: "no-referrer",
};

/** The link of the password reset email (`?token=&email=`). */
export default async function ResetPasswordPage({
  searchParams,
}: PageProps<"/cuenta/restablecer">) {
  return <ResetPasswordPageContainer searchParams={await searchParams} />;
}
