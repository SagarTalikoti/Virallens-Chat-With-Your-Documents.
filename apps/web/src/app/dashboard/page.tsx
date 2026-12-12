import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { BackendAuthNotice } from "@/components/backend-auth-notice";
import { BackendWakeNotice } from "@/components/backend-wake-notice";
import { DashboardOverview } from "@/components/dashboard-overview";
import { getServerSessionUserResult } from "@/lib/server-auth";
import {
  getServerConversations,
  getServerDeletionJobs,
  getServerDocuments,
} from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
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

  const [initialDocuments, initialConversations, initialDeletionJobs] = await Promise.all([
    getServerDocuments(),
    getServerConversations(),
    getServerDeletionJobs(),
  ]);

  return (
    <AppShell user={user} ambient initialDocuments={initialDocuments}>
      <DashboardOverview
        user={user}
        initialDocuments={initialDocuments}
        initialConversations={initialConversations}
        initialDeletionJobs={initialDeletionJobs}
      />
    </AppShell>
  );
}
