# Infinitary UX study → knbun

Source: a study of Infinitary's public site (getinfinitary.com) and its open repository (`infinitary-labs/infinitary-apps`): the design-system skill, the architecture and the product UX docs. No Infinitary code, assets or look are used. knbun keeps its own look (Inter, indigo accent, LCH greys, see `linear-ux-architecture.md` §3); only the patterns below are adopted.

---

## 1. What Infinitary does well

| Pattern | How it shows up there |
|---|---|
| **Design system as an agent skill** | `.claude/skills/<name>-design/` holds `SKILL.md`, token CSS, a manifest, and one `prompt.md` per component, so coding agents load the rules before writing UI. A lint config (oxlint, generated from component types) rejects raw values. "Never keep a second list in code": token values live in one place. |
| **Vocabulary table** | A "Never say → Say" table for the product's own wording, so the UI never leaks implementation terms. |
| **Motion tokens** | Three durations (160/360/700 ms), one easing `cubic-bezier(.32,.72,0,1)`, reduced motion sets every duration to 0. One accent colour per screen. |
| **Keyboard teaching** | The palette lists commands that can't run now, with the reason; the first key of a two-key shortcut shows the keys that can follow; tooltips show on focus, not only hover. |
| **Agent questions as decision cards** | A question comes with 2–3 options, one marked recommended, plus "something else" and a reply field; number keys pick. |
| **Answer first** | Research results lead with a one-sentence answer, then the cited source, the rest folded. |
| **Proposals as a deck** | One proposal at a time, ordered by urgency; a new arrival never displaces the one being read (a dot and an "N new" badge instead). Accept, edit, reject, put aside. |
| **Proposals tell a story** | Why, what changes, evidence; document changes shown as current vs proposed. |
| **Risk radar instead of a score** | Merge cards show 7 axes (blast radius, behaviour, undo, evidence, sensitivity, novelty, dependencies) rather than one confidence number. |
| **Reply thread and memory** | Replying to a proposal revises it in place; corrections can be kept as memory with a chosen scope. |
| **Small decision model** | A cheap, bounded model call picks from a closed set and abstains on failure. |

## 2. How it lands in knbun

| Pattern | knbun decision | Where |
|---|---|---|
| Design skill + lint | `.agents/skills/knbun-design/` (symlinked for Claude Code), checked by `design-skill.test.ts`; an ESLint rule (`knbun-design/no-raw-design-values`) instead of a generated oxlint config, since knbun already runs `@nuxt/eslint` on Nuxt UI components | ui-polish plan (C2) |
| Vocabulary | `vocabulary.md` plus the `knbun-design/vocabulary` lint rule, app wording only | ui-polish (C1) |
| Motion | `--kn-dur-quick/surface/fade` at 120/200/300 ms (knbun stays snappier than Infinitary), `ease-snappy`, reduced motion → 0 ms, enforced by the lint rule | ui-polish (C3) |
| Keyboard teaching | `disabledReason` in the palette, the next-keys strip, focusable state tooltips | ui-polish (C4) |
| Decision cards | `elicitation` gets optional `options[]`; the drawer shows buttons, keys 1–3 | milestone D23 (M3) |
| Answer first | research results open with a one-sentence answer, then the cited document | milestone D23 (M3) |
| Deck, story, reply thread | proposals one at a time; why / what changes / evidence; a reply revises in place | milestone D17, D18, D20 (M4) |
| Risk axes | 4 axes (Fit, Evidence, Effort, Reversibility), each low/medium/high with a reason, **no total**: LLM confidence isn't calibrated, and the owner always approves, so the axes say what to check | milestone D19 (M4) |
| Memory | "Keep this?" writes M1 guidance documents, scoped to the project, the workspace or this time only | milestone D21 (M4) |
| Decision model | one bounded Haiku call, closed set, 15 s timeout, abstains on failure | milestone D22 (M4/M5) |

**Deferred:** sending messages while the agent runs (needs proof the SDK takes input mid-run), swipe to decide on the phone, a replay gate.

**Not applicable:** Electron and local Whisper (voice is the device's job), isolating a separate agent harness (knbun uses the Claude Agent SDK with `settingSources: []`), generated contracts (Effect HttpApi schemas already are), multiple machines over Tailscale (covered by an earlier decision).
