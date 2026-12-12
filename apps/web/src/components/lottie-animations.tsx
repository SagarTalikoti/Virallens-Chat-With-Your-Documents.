"use client";

import dynamic from "next/dynamic";
import type { LottieProps } from "lottie-react";
import { useEffect, useState } from "react";

const Lottie = dynamic<LottieProps>(() => import("lottie-react").then((mod) => mod.Lottie), {
  ssr: false,
});

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

const DEFAULT_GROUP_TRANSFORM = {
  ty: "tr",
  p: { a: 0, k: [0, 0] },
  a: { a: 0, k: [0, 0] },
  s: { a: 0, k: [100, 100] },
  r: { a: 0, k: 0 },
  o: { a: 0, k: 100 },
  sk: { a: 0, k: 0 },
  sa: { a: 0, k: 0 },
  nm: "Transform",
};

function makeGroup(name: string, items: object[]) {
  return {
    ty: "gr",
    nm: name,
    np: items.length,
    cix: 2,
    bm: 0,
    it: [...items, DEFAULT_GROUP_TRANSFORM],
  };
}

function ease1D(t0: number, v0: number, t1: number, v1: number, t2: number) {
  return [
    { t: t0, s: [v0], i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } },
    { t: t1, s: [v1], i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } },
    { t: t2, s: [v0] },
  ];
}

function ease3D(
  t0: number,
  v0: [number, number, number],
  t1: number,
  v1: [number, number, number],
  t2: number
) {
  return [
    {
      t: t0,
      s: v0,
      i: { x: 0.42, y: 1 },
      o: { x: 0.58, y: 0 },
      ti: [0, 0, 0],
      to: [0, 0, 0],
    },
    {
      t: t1,
      s: v1,
      i: { x: 0.42, y: 1 },
      o: { x: 0.58, y: 0 },
      ti: [0, 0, 0],
      to: [0, 0, 0],
    },
    { t: t2, s: v0 },
  ];
}

/**
 * Floating multi-sheet document + status emblem Lottie animation for the Home dropzone.
 */
const UPLOAD_DROP_ANIMATION = {
  v: "5.7.4",
  fr: 60,
  ip: 0,
  op: 180,
  w: 140,
  h: 120,
  nm: "UploadDocumentFloat",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "ChatBadge",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 1, k: ease3D(0, [90, 77, 0], 90, [90, 72, 0], 180) },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("Badge", [
          { ty: "el", d: 1, s: { a: 0, k: [22, 22] }, p: { a: 0, k: [0, 0] }, nm: "Circle" },
          {
            ty: "st",
            c: { a: 0, k: [1, 1, 1, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 2.5 },
            nm: "Stroke",
          },
          {
            ty: "fl",
            c: { a: 0, k: [0.09, 0.13, 0.21, 1] },
            o: { a: 0, k: 100 },
            r: 1,
            nm: "Fill",
          },
        ]),
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: "DocAccentLine",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 1, k: ease3D(0, [70, 50, 0], 90, [70, 44, 0], 180) },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("Lines", [
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [22, 4] },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 2 },
            nm: "Line1",
          },
          {
            ty: "fl",
            c: { a: 0, k: [0.95, 0.27, 0.38, 1] },
            o: { a: 0, k: 100 },
            r: 1,
            nm: "RedFill",
          },
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [18, 3.5] },
            p: { a: 0, k: [-2, 10] },
            r: { a: 0, k: 2 },
            nm: "Line2",
          },
          {
            ty: "fl",
            c: { a: 0, k: [0.78, 0.82, 0.9, 1] },
            o: { a: 0, k: 100 },
            r: 1,
            nm: "GrayFill",
          },
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [14, 3.5] },
            p: { a: 0, k: [-4, 18] },
            r: { a: 0, k: 2 },
            nm: "Line3",
          },
          {
            ty: "fl",
            c: { a: 0, k: [0.85, 0.88, 0.94, 1] },
            o: { a: 0, k: 100 },
            r: 1,
            nm: "GrayFill2",
          },
        ]),
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 3,
      ty: 4,
      nm: "CenterDocument",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 1, k: ease3D(0, [70, 58, 0], 90, [70, 52, 0], 180) },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("Sheet", [
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [46, 56] },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 9 },
            nm: "Rect",
          },
          {
            ty: "st",
            c: { a: 0, k: [0.86, 0.88, 0.94, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 2 },
            nm: "Stroke",
          },
          { ty: "fl", c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
        ]),
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 4,
      ty: 4,
      nm: "LeftCard",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 92 },
        r: { a: 1, k: ease1D(0, -14, 90, -9, 180) },
        p: { a: 1, k: ease3D(0, [50, 62, 0], 90, [50, 57, 0], 180) },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("BackLeft", [
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [36, 46] },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 8 },
            nm: "Rect",
          },
          { ty: "fl", c: { a: 0, k: [0.85, 0.94, 0.9, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
        ]),
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 5,
      ty: 4,
      nm: "RightCard",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 95 },
        r: { a: 1, k: ease1D(0, 14, 90, 9, 180) },
        p: { a: 1, k: ease3D(0, [90, 62, 0], 90, [90, 57, 0], 180) },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("BackRight", [
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [36, 46] },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 8 },
            nm: "Rect",
          },
          {
            ty: "fl",
            c: { a: 0, k: [0.91, 0.89, 0.99, 1] },
            o: { a: 0, k: 100 },
            r: 1,
            nm: "Fill",
          },
        ]),
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
    {
      ddd: 0,
      ind: 6,
      ty: 4,
      nm: "SoftPulseCircle",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 1, k: ease1D(0, 35, 90, 60, 180) },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [70, 62, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 1, k: ease3D(0, [92, 92, 100], 90, [106, 106, 100], 180) },
      },
      shapes: [
        makeGroup("Halo", [
          { ty: "el", d: 1, s: { a: 0, k: [92, 92] }, p: { a: 0, k: [0, 0] }, nm: "Circle" },
          { ty: "fl", c: { a: 0, k: [0.39, 0.4, 0.95, 1] }, o: { a: 0, k: 14 }, r: 1, nm: "Fill" },
        ]),
      ],
      ip: 0,
      op: 180,
      st: 0,
    },
  ],
};

/**
 * Centered document-preparing orbital ring animation shown during ingestion before entering /workspace.
 */
const PREPARING_DOC_ANIMATION = {
  v: "5.7.4",
  fr: 60,
  ip: 0,
  op: 90,
  w: 120,
  h: 120,
  nm: "PreparingDocument",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "OuterRing",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 100 },
        r: {
          a: 1,
          k: [
            { t: 0, s: [0], i: { x: [0.5], y: [0.5] }, o: { x: [0.5], y: [0.5] } },
            { t: 90, s: [360] },
          ],
        },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("Arc", [
          { ty: "el", d: 1, s: { a: 0, k: [76, 76] }, p: { a: 0, k: [0, 0] }, nm: "Circle" },
          {
            ty: "st",
            c: { a: 0, k: [0.39, 0.4, 0.95, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 5 },
            lc: 2,
            lj: 2,
            d: [
              { n: "d", nm: "dash", v: { a: 0, k: 74 } },
              { n: "g", nm: "gap", v: { a: 0, k: 180 } },
            ],
            nm: "Stroke",
          },
        ]),
      ],
      ip: 0,
      op: 90,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: "TrackRing",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup("Track", [
          { ty: "el", d: 1, s: { a: 0, k: [76, 76] }, p: { a: 0, k: [0, 0] }, nm: "Circle" },
          {
            ty: "st",
            c: { a: 0, k: [0.9, 0.92, 0.98, 1] },
            o: { a: 0, k: 100 },
            w: { a: 0, k: 5 },
            nm: "Stroke",
          },
        ]),
      ],
      ip: 0,
      op: 90,
      st: 0,
    },
    {
      ddd: 0,
      ind: 3,
      ty: 4,
      nm: "ScanSheet",
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [60, 60, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 1, k: ease3D(0, [94, 94, 100], 45, [104, 104, 100], 90) },
      },
      shapes: [
        makeGroup("Page", [
          {
            ty: "rc",
            d: 1,
            s: { a: 0, k: [28, 36] },
            p: { a: 0, k: [0, 0] },
            r: { a: 0, k: 6 },
            nm: "Rect",
          },
          {
            ty: "st",
            c: { a: 0, k: [0.39, 0.4, 0.95, 1] },
            o: { a: 0, k: 90 },
            w: { a: 0, k: 2 },
            nm: "Stroke",
          },
          { ty: "fl", c: { a: 0, k: [0.39, 0.4, 0.95, 1] }, o: { a: 0, k: 16 }, r: 1, nm: "Fill" },
        ]),
      ],
      ip: 0,
      op: 90,
      st: 0,
    },
  ],
};

/**
 * Three-dot wave Lottie animation displayed inside the assistant thinking state after submitting a prompt.
 */
const THINKING_DOTS_ANIMATION = {
  v: "5.7.4",
  fr: 60,
  ip: 0,
  op: 60,
  w: 64,
  h: 24,
  nm: "ThinkingDots",
  ddd: 0,
  assets: [],
  layers: [0, 1, 2].map((index) => {
    const t0 = index * 8;
    const t1 = t0 + 15;
    const t2 = t0 + 30;
    const xPos = 16 + index * 16;
    return {
      ddd: 0,
      ind: index + 1,
      ty: 4,
      nm: `Dot${index}`,
      sr: 1,
      bm: 0,
      ao: 0,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [45], i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } },
            { t: t0, s: [45], i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } },
            { t: t1, s: [100], i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } },
            { t: t2, s: [45], i: { x: [0.42], y: [1] }, o: { x: [0.58], y: [0] } },
            { t: 60, s: [45] },
          ],
        },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            {
              t: 0,
              s: [xPos, 14, 0],
              i: { x: 0.42, y: 1 },
              o: { x: 0.58, y: 0 },
              ti: [0, 0, 0],
              to: [0, 0, 0],
            },
            {
              t: t0,
              s: [xPos, 14, 0],
              i: { x: 0.42, y: 1 },
              o: { x: 0.58, y: 0 },
              ti: [0, 0, 0],
              to: [0, 0, 0],
            },
            {
              t: t1,
              s: [xPos, 8, 0],
              i: { x: 0.42, y: 1 },
              o: { x: 0.58, y: 0 },
              ti: [0, 0, 0],
              to: [0, 0, 0],
            },
            {
              t: t2,
              s: [xPos, 14, 0],
              i: { x: 0.42, y: 1 },
              o: { x: 0.58, y: 0 },
              ti: [0, 0, 0],
              to: [0, 0, 0],
            },
            { t: 60, s: [xPos, 14, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        makeGroup(`Dot${index}Shape`, [
          { ty: "el", d: 1, s: { a: 0, k: [8, 8] }, p: { a: 0, k: [0, 0] }, nm: "Dot" },
          { ty: "fl", c: { a: 0, k: [0.39, 0.4, 0.95, 1] }, o: { a: 0, k: 100 }, r: 1, nm: "Fill" },
        ]),
      ],
      ip: 0,
      op: 60,
      st: 0,
    };
  }),
};

export function UploadDropLottie({ active = false }: { active?: boolean }) {
  const reduced = useReducedMotion();
  return (
    <div
      data-testid="lottie-upload-drop"
      className={`mx-auto flex h-24 w-28 items-center justify-center transition-transform duration-300 ${
        active ? "scale-105" : ""
      }`}
      aria-hidden="true"
    >
      <Lottie
        src={UPLOAD_DROP_ANIMATION}
        loop={!reduced}
        autoplay={!reduced}
        style={{ width: 112, height: 96 }}
      />
    </div>
  );
}

export function PreparingDocLottie() {
  const reduced = useReducedMotion();
  return (
    <div
      data-testid="lottie-preparing-doc"
      className="mx-auto flex h-24 w-24 items-center justify-center"
      aria-hidden="true"
    >
      <Lottie
        src={PREPARING_DOC_ANIMATION}
        loop={!reduced}
        autoplay={!reduced}
        style={{ width: 96, height: 96 }}
      />
    </div>
  );
}

export function ThinkingDotsLottie() {
  const reduced = useReducedMotion();
  return (
    <div
      data-testid="lottie-thinking-dots"
      className="inline-flex h-6 w-14 items-center justify-center"
      aria-hidden="true"
    >
      <Lottie
        src={THINKING_DOTS_ANIMATION}
        loop={!reduced}
        autoplay={!reduced}
        style={{ width: 56, height: 24 }}
      />
    </div>
  );
}
