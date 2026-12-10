---
name: frontend-design
description: >-
  Design and implement polished, minimal, accessible SaaS interfaces for ViralLens
  using a white canvas, restrained blue accents, Inter typography, subtle borders,
  and Lucide icons. Activate when creating or modifying pages, UI components,
  layouts, styling, Tailwind classes, design tokens, or visual states.
---

# ViralLens Frontend Design

Build calm, high-clarity SaaS interfaces for document upload, inspection, and grounded Q&A. Every pixel must serve comprehension and trust.

## When to Activate

- Creating or updating UI components, pages, layouts, drawers, modals, or empty/error states.
- Styling components, adjusting typography, spacing, borders, icons, or responsive breakpoints.
- Auditing visual hierarchy, accessibility, or replacing placeholder/AI-slop UI.

## Before Editing: Inspect First

1. Read existing design tokens, global CSS (`app/globals.css` or Tailwind config), layout files, and shared UI primitives before writing new styles or components.
2. Check existing Lucide icon imports and component props so new UI reuses established primitives instead of duplicating buttons, badges, or inputs.

## ViralLens Design Standards

- **Surface & Color**: Pure white canvas (`#FFFFFF`) with subtle neutral surfaces (`#F8FAFC` / `slate-50`), hairline 1px borders (`slate-200`), and dark slate text (`slate-900` primary, `slate-600` secondary).
- **Restrained Accent**: Use a single crisp blue accent (`blue-600` / `#2563EB`, hover `blue-700`, subtle tint `blue-50`) strictly for primary actions, active navigation, and citation/focus states.
- **Typography**: `Inter` across UI copy; monospace only for IDs or technical metadata. Use clear scale hierarchy, tight headings, and `tabular-nums` on counts, page numbers, and file sizes.
- **Icons**: Use `lucide-react` exclusively with consistent stroke width (`1.75` or `2`) and size (`16px` inline, `20px` toolbar). Never mix icon libraries or inline arbitrary SVG art.
- **Restraint**: Prefer whitespace and clean dividers over nested boxes. Every control rendered on screen must be wired to real behavior.

See [the ViralLens Design System Reference](./references/design-system.md) for exact tokens, component patterns, and accessibility requirements.

## Step-by-Step Implementation Workflow

1. **Inspect existing UI**: Locate existing layout, theme tokens, and reusable components in the workspace.
2. **Define functional hierarchy**: Identify the single primary action per view, secondary actions, and required states (loading, empty, error, populated).
3. **Implement minimal markup**:
   - Use semantic HTML (`main`, `nav`, `header`, `button`, `label`) and accessible form controls.
   - Apply subtle 1px borders (`border-slate-200`) instead of heavy drop shadows.
   - Ensure keyboard focus rings (`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2`).
4. **Enforce strict TypeScript**: Type all component props explicitly (`strict: true`, zero `any`). Validate any UI-bound API payloads cleanly.
5. **Verify**:
   - Run TypeScript typecheck (`npx tsc --noEmit`) and linter/build checks.
   - Inspect rendered UI in a real browser at desktop (`1280px+`) and mobile (`375px`) widths to confirm contrast, alignment, and zero dead controls.

## Common Mistakes to Avoid

- **Generic AI visuals**: Avoid hero gradients, glowing cards, glassmorphism, floating blobs, or decorative illustrations.
- **Card overload**: Do not wrap every list item or metric in thick-bordered, shadowed cards when a clean table or divided list reads faster.
- **Non-functional controls**: Never render mock buttons, fake search bars, disabled "coming soon" toggles, or hardcoded dummy metrics.
- **Accessibility gaps**: Never use clickable `<div>`s instead of `<button>`/`<a>`, omit `aria-label` on icon-only buttons, or drop below WCAG AA contrast (`4.5:1` body text).

## Official Documentation

- [Tailwind CSS Documentation](https://tailwindcss.com/docs)
- [Lucide Icons Reference](https://lucide.dev/icons/)
- [WAI-ARIA Authoring Practices Guide (APG)](https://www.w3.org/WAI/ARIA/apg/)
