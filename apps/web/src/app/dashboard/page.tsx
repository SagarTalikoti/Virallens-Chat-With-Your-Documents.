import { auth } from "@clerk/nextjs/server";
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
  const authObj = await auth();
  if (!authObj.userId) {
    redirect("/sign-in");
  }
  const token = await authObj.getToken();

  const [session, initialDocuments, initialConversations, initialDeletionJobs] = await Promise.all([
    getServerSessionUserResult({
      getAuth: () =>
        Promise.resolve({
          userId: authObj.userId,
          getToken: () => (token ? Promise.resolve(token) : authObj.getToken()),
        }),
    }),
    token ? getServerDocuments(token) : Promise.resolve([]),
    token ? getServerConversations(token) : Promise.resolve([]),
    token ? getServerDeletionJobs(token) : Promise.resolve([]),
  ]);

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
