import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getServerSessionUser } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const user = await getServerSessionUser();
  if (user) {
    redirect("/dashboard");
  }
  return <AuthForm mode="register" />;
}
