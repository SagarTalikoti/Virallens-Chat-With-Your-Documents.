import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { SettingsPanel } from "@/components/settings-panel";
import { getServerSessionUser } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/sign-in");
  }

  return (
    <AppShell user={user}>
      <SettingsPanel user={user} />
    </AppShell>
  );
}
