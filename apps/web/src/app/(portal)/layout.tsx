import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { BackendAuthNotice } from "@/components/backend-auth-notice";
import { BackendWakeNotice } from "@/components/backend-wake-notice";
import { getServerSessionUserResult } from "@/lib/server-auth";
import { getServerDocuments } from "@/lib/server-documents";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const authObj = await auth();
  if (!authObj.userId) {
    redirect("/sign-in");
  }
  const token = await authObj.getToken();

  const [session, initialDocuments] = await Promise.all([
    getServerSessionUserResult({
      getAuth: () =>
        Promise.resolve({
          userId: authObj.userId,
          getToken: () => (token ? Promise.resolve(token) : authObj.getToken()),
        }),
    }),
    token ? getServerDocuments(token) : Promise.resolve([]),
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

  return (
    <AppShell user={session.user} initialDocuments={initialDocuments}>
      {children}
    </AppShell>
  );
}
