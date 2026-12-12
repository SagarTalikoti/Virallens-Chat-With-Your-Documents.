import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BackendAuthNotice } from "@/components/backend-auth-notice";
import { BackendWakeNotice } from "@/components/backend-wake-notice";
import { SettingsPanel } from "@/components/settings-panel";
import { getServerSessionUserResult } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSessionUserResult();
  if (session.status === "unauthenticated") {
    redirect("/sign-in");
  }
  if (session.status === "backend_unauthorized") {
    return <BackendAuthNotice detail={session.reason} />;
  }
  if (session.status === "waking") {
    return <BackendWakeNotice detail={session.reason} />;
  }
  const user = session.user;

  return (
    <AppShell user={user}>
      <SettingsPanel user={user} />
    </AppShell>
  );
}
