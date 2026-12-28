import type { Metadata } from "next";
import { VerifyEmailPageContainer } from "@/modules/account/ui/auth-pages.containers";

export const metadata: Metadata = {
  title: "Confirma tu correo",
  robots: { index: false },
  // The URL carries a single-use code: never send it to another site.
  referrer: "no-referrer",
};

/** The link of the confirmation email (`?code=`). */
export default async function VerifyEmailPage({
  searchParams,
}: PageProps<"/cuenta/verificar">) {
  return <VerifyEmailPageContainer searchParams={await searchParams} />;
}
