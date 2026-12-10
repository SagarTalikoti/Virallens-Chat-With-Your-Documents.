import Link from "next/link";
import { SignUp } from "@clerk/nextjs";
import { FileText } from "lucide-react";

export const dynamic = "force-dynamic";

export default function SignUpPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-surface-secondary px-4 py-12">
      <div className="mb-6 flex items-center gap-2.5">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-primary text-white">
            <FileText className="h-4 w-4" aria-hidden="true" />
          </div>
          <span className="text-base font-semibold tracking-tight text-ink-primary">ViralLens</span>
        </Link>
      </div>
      <SignUp />
    </main>
  );
}
