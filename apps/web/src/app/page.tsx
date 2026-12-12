import { currentUser } from "@clerk/nextjs/server";
import { ArrowRight, FileCheck2, Lock, SearchCheck } from "lucide-react";
import Link from "next/link";
import { ViralLensLogo } from "@/components/brand-icons";
import { UploadDropLottie } from "@/components/lottie-animations";

export default async function HomePage() {
  const user = await currentUser();

  return (
    <div className="min-h-screen bg-surface-page text-ink-primary">
      {/* Crisp Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-line-subtle bg-surface-page/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="focus-visible:outline-none">
            <ViralLensLogo />
          </Link>

          <div className="flex items-center gap-2.5">
            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-xl bg-vl-gradient px-4 py-2 text-xs font-semibold text-white shadow-[0_4px_14px_rgba(99,91,255,0.24)] transition-transform hover:scale-[1.01]"
              >
                <span>Open Workspace</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="rounded-xl px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-secondary hover:text-ink-primary"
                >
                  Sign in
                </Link>
                <Link
                  href="/sign-up"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-vl-gradient px-4 py-2 text-xs font-semibold text-white shadow-[0_4px_14px_rgba(99,91,255,0.24)] transition-transform hover:scale-[1.01]"
                >
                  <span>Get started</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Focused Editorial Hero */}
      <main className="mx-auto max-w-5xl px-4 pb-20 pt-14 sm:px-6 sm:pt-20">
        <div className="mx-auto max-w-2xl text-center animate-vl-fade-up">
          <h1 className="text-4xl font-bold tracking-tight text-ink-primary sm:text-5xl sm:leading-[1.12]">
            Read faster. Verify every answer directly in your files.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-ink-secondary">
            Upload PDFs, spreadsheets, slides, images, or code into private storage. Inspect pages
            side-by-side and receive clear answers anchored to exact document locations.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-xl bg-vl-gradient px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(99,91,255,0.28)] transition-transform hover:scale-[1.01]"
              >
                <span>Upload a document</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/sign-up"
                  className="inline-flex items-center gap-2 rounded-xl bg-vl-gradient px-6 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(99,91,255,0.28)] transition-transform hover:scale-[1.01]"
                >
                  <span>Get started</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/sign-in"
                  className="inline-flex items-center rounded-xl border border-line-subtle bg-surface-page px-5 py-3 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-secondary"
                >
                  <span>Sign in</span>
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Visual Product Preview with Lottie */}
        <div className="mx-auto mt-12 max-w-3xl rounded-2xl border border-line-subtle bg-surface-secondary/50 p-3 shadow-[0_14px_48px_rgba(15,23,42,0.05)] animate-vl-fade-up">
          <div className="grid gap-4 rounded-xl border border-line-subtle bg-surface-page p-6 sm:grid-cols-2 sm:items-center">
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D3D8E6] bg-surface-secondary/40 px-5 py-7 text-center">
              <UploadDropLottie />
              <p className="mt-2 text-xs font-semibold text-ink-primary">
                Multi-format Private Dropzone
              </p>
              <p className="mt-1 text-[11px] text-ink-secondary">
                PDF, DOCX, XLSX, PPTX, CSV, Images &amp; Code
              </p>
            </div>

            <div className="space-y-3 text-left">
              <div className="ml-auto max-w-[85%] rounded-2xl bg-[#F2F3F8] px-3.5 py-2 text-xs font-medium text-ink-primary">
                Summarize key submission dates and fees
              </div>
              <div className="space-y-2 rounded-xl border border-line-subtle bg-surface-page p-3.5">
                <p className="text-xs font-semibold text-ink-primary">
                  Key Dates &amp; Fee Schedule
                </p>
                <ul className="space-y-1 text-[11.5px] leading-relaxed text-ink-secondary">
                  <li>
                    <strong className="text-ink-primary">Final Deadline:</strong> Listed directly on
                    Page 2
                  </li>
                  <li>
                    <strong className="text-ink-primary">Source Jump:</strong> Click any citation to
                    scroll the viewer straight to the page
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Clean 3-Column Feature Strip */}
        <section className="mt-14 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-line-subtle bg-surface-page p-5">
            <FileCheck2 className="h-5 w-5 text-brand-primary" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-semibold text-ink-primary">
              Multi-format Parsing
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              Extracts structured pages, tables, slides, sheets, and OCR scans while keeping exact
              source coordinates.
            </p>
          </div>

          <div className="rounded-xl border border-line-subtle bg-surface-page p-5">
            <SearchCheck className="h-5 w-5 text-brand-primary" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-semibold text-ink-primary">
              Honest Grounded Answers
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              Combines semantic and keyword retrieval. When evidence is missing, it clearly states
              so instead of guessing.
            </p>
          </div>

          <div className="rounded-xl border border-line-subtle bg-surface-page p-5">
            <Lock className="h-5 w-5 text-brand-primary" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-semibold text-ink-primary">
              Private Tenant Isolation
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              Every file, version, chunk, and conversation is strictly scoped to your authenticated
              account.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
