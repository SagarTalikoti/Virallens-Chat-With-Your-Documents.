import { currentUser } from "@clerk/nextjs/server";
import { ArrowRight, CloudUpload, FileText, Lock, Zap } from "lucide-react";
import Link from "next/link";
import { ViralLensLogo, ViralLensRoundMark } from "@/components/brand-icons";

interface FloatingDocBadgeProps {
  label: string;
  fillColor: string;
  foldColor: string;
  shadowColor: string;
  tiltClass: string;
  positionClass: string;
  floatDelay?: string;
}

function FloatingDocBadge({
  label,
  fillColor,
  foldColor,
  shadowColor,
  tiltClass,
  positionClass,
  floatDelay = "0s",
}: FloatingDocBadgeProps) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute hidden lg:block ${positionClass}`}
    >
      <div className="animate-vl-float" style={{ animationDelay: floatDelay }}>
        <div
          className={`flex h-[68px] w-[68px] items-center justify-center rounded-[18px] bg-white/95 ring-1 ring-slate-200/75 backdrop-blur-sm ${tiltClass}`}
          style={{
            boxShadow: `0 18px 36px -12px ${shadowColor}, 0 6px 16px -4px rgba(15, 23, 42, 0.06)`,
          }}
        >
          <svg viewBox="0 0 44 50" className="h-11 w-10" fill="none">
            <path
              d="M6 2C3.79086 2 2 3.79086 2 6V44C2 46.2091 3.79086 48 6 48H38C40.2091 48 42 46.2091 42 44V14.5L29.5 2H6Z"
              fill={fillColor}
            />
            <path
              d="M29.5 2V11.5C29.5 13.1569 30.8431 14.5 32.5 14.5H42L29.5 2Z"
              fill={foldColor}
            />
            <rect x="6.5" y="21.5" width="31" height="15" rx="3.5" fill="rgba(255,255,255,0.18)" />
            <text
              x="22"
              y="32"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="9.5"
              fontWeight="800"
              fontFamily="Inter, system-ui, sans-serif"
              letterSpacing="0.02em"
            >
              {label}
            </text>
          </svg>
        </div>
      </div>
    </div>
  );
}

export default async function HomePage() {
  const user = await currentUser();
  const primaryHref = user ? "/dashboard" : "/sign-up";
  const workspaceHref = user ? "/dashboard" : "/sign-in";

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-white text-[#111827]">
      {/* Soft Lavender Sweeping Wave Backdrop */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 85% 60% at 50% 0%, #FFFFFF 45%, rgba(244, 240, 255, 0.85) 100%)",
          }}
        />
        <svg
          viewBox="0 0 1440 760"
          preserveAspectRatio="none"
          className="absolute bottom-0 left-0 h-[78%] w-full"
          fill="none"
        >
          <defs>
            <linearGradient id="vl-wave-left" x1="0%" y1="30%" x2="70%" y2="100%">
              <stop offset="0%" stopColor="#E9DDFF" stopOpacity="0.65" />
              <stop offset="65%" stopColor="#F3EEFF" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="vl-wave-right" x1="100%" y1="20%" x2="30%" y2="100%">
              <stop offset="0%" stopColor="#E6DAFF" stopOpacity="0.62" />
              <stop offset="65%" stopColor="#F4EFFF" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M0 155C220 130 340 330 610 475C850 605 1140 620 1440 535V760H0V155Z"
            fill="url(#vl-wave-left)"
          />
          <path
            d="M1440 120C1190 140 1040 365 770 495C510 620 250 615 0 510V760H1440V120Z"
            fill="url(#vl-wave-right)"
          />
          <ellipse cx="720" cy="360" rx="520" ry="260" fill="#FFFFFF" fillOpacity="0.72" />
        </svg>
      </div>

      {/* Minimal Header */}
      <header className="relative z-10 w-full">
        <div className="mx-auto flex h-20 max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link
            href="/"
            className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5D1EF5]"
          >
            <ViralLensLogo />
          </Link>

          <div className="flex items-center gap-3">
            {!user ? (
              <Link
                href="/sign-in"
                className="hidden rounded-full px-4 py-2 text-[13px] font-medium text-[#475569] transition-colors hover:bg-[#F3EFFF] hover:text-[#4C1D95] sm:inline-flex"
              >
                Sign in
              </Link>
            ) : null}
            <Link
              href={workspaceHref}
              className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#6523F7] to-[#4C16E4] px-5 py-2.5 text-[13px] font-semibold text-white shadow-[0_8px_22px_rgba(91,33,246,0.3)] transition-all duration-150 hover:scale-[1.02] hover:shadow-[0_10px_26px_rgba(91,33,246,0.38)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5D1EF5] focus-visible:ring-offset-2"
            >
              <span>Open Workspace</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {/* Main Centered Hero + Bottom Feature Bar */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-5 pb-12 pt-4 sm:px-8">
        <div className="relative flex w-full max-w-4xl flex-col items-center py-8 text-center sm:py-12">
          {/* Floating File Format Badges */}
          <FloatingDocBadge
            label="PDF"
            fillColor="#E12D39"
            foldColor="#FCA5A5"
            shadowColor="rgba(225, 45, 57, 0.25)"
            tiltClass="-rotate-12"
            positionClass="left-[4%] top-[8%]"
            floatDelay="0s"
          />
          <FloatingDocBadge
            label="DOCX"
            fillColor="#2563EB"
            foldColor="#93C5FD"
            shadowColor="rgba(37, 99, 235, 0.25)"
            tiltClass="-rotate-6"
            positionClass="left-[-1%] bottom-[16%]"
            floatDelay="0.9s"
          />
          <FloatingDocBadge
            label="XLSX"
            fillColor="#10B981"
            foldColor="#6EE7B7"
            shadowColor="rgba(16, 185, 129, 0.25)"
            tiltClass="rotate-12"
            positionClass="right-[4%] top-[10%]"
            floatDelay="0.45s"
          />
          <FloatingDocBadge
            label="PPTX"
            fillColor="#F97316"
            foldColor="#FDBA74"
            shadowColor="rgba(249, 115, 22, 0.25)"
            tiltClass="rotate-6"
            positionClass="right-[-1%] bottom-[14%]"
            floatDelay="1.35s"
          />

          {/* Branded Shining Workspace Badge */}
          <div className="vl-shining-pill-rim inline-flex shadow-[0_8px_24px_rgba(91,33,246,0.14),0_2px_6px_rgba(15,23,42,0.04)] animate-vl-fade-up">
            <div className="relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-gradient-to-b from-white via-[#FAF8FF] to-[#F3EEFF] px-4 py-1.5 text-[13px] font-semibold tracking-[-0.01em] text-[#1E1B4B] ring-1 ring-inset ring-white/90">
              <span
                aria-hidden="true"
                className="vl-pill-sheen-beam pointer-events-none absolute inset-y-0 left-0 w-1/2 opacity-75"
              />
              <ViralLensRoundMark size={16} className="relative z-10" />
              <span className="relative z-10 bg-gradient-to-r from-[#1E1B4B] via-[#4C1D95] to-[#5B21F6] bg-clip-text text-transparent">
                Source-Verified Workspace
              </span>
            </div>
          </div>

          {/* Hero Title */}
          <h1 className="mt-6 max-w-3xl text-[36px] font-extrabold tracking-[-0.03em] text-[#111827] leading-[1.12] sm:text-[54px] animate-vl-fade-up">
            Chat with Your{" "}
            <span className="relative inline-block bg-gradient-to-r from-[#5B21F6] to-[#6D28D9] bg-clip-text text-transparent">
              Documents
              <svg
                aria-hidden="true"
                viewBox="0 0 110 14"
                className="pointer-events-none absolute -bottom-1.5 left-1 w-[42%] text-[#6D28D9]"
                fill="none"
              >
                <path
                  d="M3 10C32 3.5 74 3 106 8.5"
                  stroke="currentColor"
                  strokeWidth="4.2"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </h1>

          {/* Subtitle */}
          <p className="mt-5 max-w-xl text-[15.5px] leading-relaxed text-[#475569] sm:text-[18px] animate-vl-fade-up">
            Upload your files and get accurate, source-based answers instantly.
          </p>

          {/* Primary Pill CTA */}
          <div className="mt-8 animate-vl-fade-up">
            <Link
              href={primaryHref}
              className="inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-[#6624F8] via-[#5B21F6] to-[#4B14E0] px-8 py-3.5 text-[15px] font-semibold text-white shadow-[0_14px_30px_rgba(91,33,246,0.34)] transition-all duration-150 hover:scale-[1.02] hover:shadow-[0_18px_36px_rgba(91,33,246,0.42)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5D1EF5] focus-visible:ring-offset-2"
            >
              <CloudUpload className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
              <span>Upload a Document</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Bottom 3-Column Feature Pill Card */}
        <section
          aria-label="Key capabilities"
          className="mt-4 w-full max-w-[900px] rounded-[24px] border border-white bg-white/95 px-6 py-5 shadow-[0_22px_54px_rgba(91,33,246,0.09),0_4px_18px_rgba(15,23,42,0.04)] backdrop-blur-md sm:mt-8 sm:px-8 sm:py-6 animate-vl-fade-up"
        >
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3 md:gap-0 md:divide-x md:divide-slate-200/80">
            <div className="flex items-center gap-4 md:pr-6">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F4EEFF] text-[#5B21F6]">
                <Zap className="h-5 w-5 fill-[#5B21F6]" strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="text-left">
                <h2 className="text-[15px] font-bold text-[#111827]">Ask Questions</h2>
                <p className="mt-0.5 text-[13px] text-[#64748B]">Get instant answers.</p>
              </div>
            </div>

            <div className="flex items-center gap-4 md:px-7">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F4EEFF] text-[#5B21F6]">
                <FileText className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </div>
              <div className="text-left">
                <h2 className="text-[15px] font-bold text-[#111827]">Cite Sources</h2>
                <p className="mt-0.5 text-[13px] text-[#64748B]">See exact references.</p>
              </div>
            </div>

            <div className="flex items-center gap-4 md:pl-7">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F4EEFF] text-[#5B21F6]">
                <Lock className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </div>
              <div className="text-left">
                <h2 className="text-[15px] font-bold text-[#111827]">Private &amp; Secure</h2>
                <p className="mt-0.5 text-[13px] text-[#64748B]">Your data stays private.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
