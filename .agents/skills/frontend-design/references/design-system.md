# ViralLens Design System Reference

## Color Tokens

| Role            | Token / Value                                                          | Usage                                                     |
| :-------------- | :--------------------------------------------------------------------- | :-------------------------------------------------------- |
| Canvas          | `#FFFFFF` (`bg-white`)                                                 | Primary application background                            |
| Subtle surface  | `#F8FAFC` (`bg-slate-50`)                                              | Sidebar, table headers, citation quote blocks, hover rows |
| Border          | `#E2E8F0` (`border-slate-200`)                                         | Hairline dividers, inputs, containers                     |
| Strong border   | `#CBD5E1` (`border-slate-300`)                                         | Input hover/active borders                                |
| Text primary    | `#0F172A` (`text-slate-900`)                                           | Headings, primary copy, active labels                     |
| Text secondary  | `#475569` (`text-slate-600`)                                           | Metadata, descriptions, timestamps                        |
| Text muted      | `#64748B` (`text-slate-500`)                                           | Captions, placeholders (ensure >= 4.5:1 on white)         |
| Primary accent  | `#2563EB` (`bg-blue-600` / `text-blue-600`)                            | Primary CTA, active tab, citation pills, focus ring       |
| Accent hover    | `#1D4ED8` (`hover:bg-blue-700`)                                        | Primary CTA hover                                         |
| Accent tint     | `#EFF6FF` (`bg-blue-50`)                                               | Selected document row, active citation highlight          |
| Semantic status | `emerald-700`/`emerald-50`, `amber-700`/`amber-50`, `red-700`/`red-50` | Indexed, processing, and error badges only                |

## Typography & Spacing

- **Font**: `Inter` loaded via `next/font/google` with CSS variable `--font-inter`.
- **Scale**:
  - Page title: `text-xl font-semibold tracking-tight text-slate-900`
  - Section heading: `text-sm font-semibold text-slate-900`
  - Body / chat answer: `text-sm leading-6 text-slate-800`
  - Metadata / table cell: `text-xs text-slate-600 tabular-nums`
- **Spacing**: Consistent 4px/8px rhythm (`gap-2`, `gap-4`, `p-4`, `p-6`). Keep generous breathing room around reading panes.

## ViralLens UI Patterns

- **Document List**: Compact rows separated by `divide-y divide-slate-200` inside a single `border border-slate-200 rounded-lg` container — not a grid of oversized cards.
- **Citation Chips**: Inline clickable `<button>` pills (`bg-blue-50 text-blue-700 border border-blue-200 rounded px-1.5 py-0.5 text-xs font-medium tabular-nums`) showing `[Doc Title, p. N]`, opening or highlighting the exact source passage.
- **Insufficient Evidence Callout**: Calm neutral-bordered notice (`bg-slate-50 border border-slate-200`) clearly stating what could not be verified from indexed documents.
- **Document Processing / Empty States**: Actionable text + single primary action (e.g., upload PDF button) with concise constraints (accepted format, max file size).

## Accessibility Checklist

- [ ] Every icon-only button has an accurate `aria-label`.
- [ ] All interactive controls are native `<button>`, `<a>`, or `<input>` elements reachable via `Tab`.
- [ ] Modals/drawers trap or manage focus and close on `Escape`.
- [ ] Form errors are linked via `aria-describedby` and announced clearly.
- [ ] Color is never the sole indicator of state (pair status colors with clear text labels/icons).
- [ ] Contrast meets WCAG 2.1 AA (`>= 4.5:1` normal text, `>= 3:1` UI borders/icons).
