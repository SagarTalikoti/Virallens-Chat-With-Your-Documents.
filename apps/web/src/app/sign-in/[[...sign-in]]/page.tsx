import Link from "next/link";
import { SignIn } from "@clerk/nextjs";
import { ViralLensLogo } from "@/components/brand-icons";

export const dynamic = "force-dynamic";

export default function SignInPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-surface-secondary px-4 py-12">
      <div className="mb-6 flex items-center gap-2.5">
        <Link href="/" className="focus-visible:outline-none">
          <ViralLensLogo />
        </Link>
      </div>
      <SignIn />
    </main>
  );
}
