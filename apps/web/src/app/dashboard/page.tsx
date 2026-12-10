import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { DashboardOverview } from "@/components/dashboard-overview";
import { getServerSessionUser } from "@/lib/server-auth";
import {
  getServerConversations,
  getServerDeletionJobs,
  getServerDocuments,
} from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getServerSessionUser();
  if (!user) {
    redirect("/sign-in");
  }

  const [initialDocuments, initialConversations, initialDeletionJobs] = await Promise.all([
    getServerDocuments(),
    getServerConversations(),
    getServerDeletionJobs(),
  ]);

  return (
    <AppShell user={user}>
      <DashboardOverview
        user={user}
        initialDocuments={initialDocuments}
        initialConversations={initialConversations}
        initialDeletionJobs={initialDeletionJobs}
      />
    </AppShell>
  );
}
