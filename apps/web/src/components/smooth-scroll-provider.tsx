"use client";

import Lenis from "lenis";
import { useEffect, useRef, type ReactNode } from "react";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Enables buttery Lenis inertia scrolling across top-level document routes
 * while honoring prefers-reduced-motion.
 */
export function SmoothScrollProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (prefersReducedMotion()) return;

    const lenis = new Lenis({
      duration: 0.95,
      easing: (t) => 1 - Math.pow(1 - t, 3),
      smoothWheel: true,
      wheelMultiplier: 0.95,
      prevent: (node) =>
        Boolean(
          node instanceof Element &&
          node.closest(
            "[data-lenis-prevent], .overflow-auto, .overflow-y-auto, .overflow-x-auto, [role='dialog']"
          )
        ),
    });

    let rafId = 0;
    const raf = (time: number) => {
      lenis.raf(time);
      rafId = window.requestAnimationFrame(raf);
    };
    rafId = window.requestAnimationFrame(raf);

    return () => {
      window.cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, []);

  return <>{children}</>;
}

/**
 * Smooth Lenis scroll wrapper for independent split-pane scroll containers (e.g. chat messages).
 */
export function LenisScrollContainer({
  children,
  className = "",
  containerRef,
  testId,
}: {
  children: ReactNode;
  className?: string;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  testId?: string;
}) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const resolvedRef = containerRef ?? localRef;

  useEffect(() => {
    const wrapper = resolvedRef.current;
    const content = contentRef.current;
    if (!wrapper || !content || prefersReducedMotion()) return;

    const lenis = new Lenis({
      wrapper,
      content,
      duration: 0.85,
      easing: (t) => 1 - Math.pow(1 - t, 3),
      smoothWheel: true,
      wheelMultiplier: 0.95,
    });

    let rafId = 0;
    const raf = (time: number) => {
      lenis.raf(time);
      rafId = window.requestAnimationFrame(raf);
    };
    rafId = window.requestAnimationFrame(raf);

    return () => {
      window.cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, [resolvedRef]);

  return (
    <div ref={resolvedRef} data-testid={testId} className={className}>
      <div ref={contentRef}>{children}</div>
    </div>
  );
}
