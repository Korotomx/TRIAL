<div align="center">

# Backward

**Don't start at chapter one. Start from the goal.**

Turn any paper, lecture note, or transcript into a study plan backed by a prerequisite graph.

<p>No login. No setup. Paste a paper and see what you're missing.</p>

[Live Demo](https://prereq-graph-za77za4aexl.qoder.zone/) · [Source](https://github.com/Korotomx/TRIAL) · [Deploy notes](DEPLOY.md)

<sub>Built for the 2026 Qoder University Creativity Competition · StudyHack track</sub>

![status](https://img.shields.io/badge/status-beta-orange)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![Deno](https://img.shields.io/badge/Deno-Functions-000000?logo=deno&logoColor=white)

<img src="evidence/landing-1440-top.png" alt="Backward landing page" width="100%" />

</div>

## Why Backward?

You can read a paper's conclusion and still get stuck on the very first step: **what do I need to learn first?**

- Mind maps show hierarchy, not *why* something is a prerequisite.
- Chat gives you linear explanations that vanish the moment you close the tab.
- Search leaves you piecing together fragments.

Backward makes missing prerequisites explicit. Every node is either anchored to a verbatim quote or clearly labeled as external knowledge; every edge carries a warrant, and nothing outside the source material is passed off as a quote.

| | Mind map | Chat | Backward |
|---|---|---|---|
| Structure | Hierarchy | Linear | Dependency graph |
| Why is this node here? | — | Prose | Warrant on every edge |
| Where does it come from? | — | — | Verbatim quote + semantic judge |
| What do I learn next? | Manual | Manual | Now / Next / Later, with blockers |

## What you get

| | |
|---|---|
| **Derivation chain** | Every edge answers *"why is this needed?"*—no warrant, no edge. |
| **Source-anchored** | Verbatim quote matching paired with a semantic judge; partial support is discounted. External knowledge is explicitly labeled, never fabricated as a quote. |
| **Expandable** | Expand a Study Plan row to see its prerequisites, ask a focused question, or open the same item in Graph. |
| **Knows when to stop** | Atomic facts, vague goals, and unsupported claims receive explicit states instead of forced decomposition. |
| **Explanation frame fallback** | When a node cannot be broken down further, it expands into a *what / why / how* frame with explanatory edges. |
| **No login** | Open the link, paste a paper, and go. Responsive down to 390px. |

## See it

These screenshots show **Graph**. **Study Plan** opens by default. The view switch remembers your choice in this browser.

| Transformer example | 52-page PDF |
|---|---|
| ![Transformer example dependency graph](evidence/swarm-graph-after-1440.png) | ![52-page PDF dependency graph](evidence/live-pdf-graph-1440.png) |

## Use it in five steps

1. **Add material** — Paste text or upload a `.pdf`, `.md`, or `.txt` file (up to 400k characters or 120 PDF pages).
2. **Pick a goal** — Choose from up to three suggested targets or write your own.
3. **Start with Now** — Study Plan groups prerequisites into Now, Next and Later. Each blocked item lists what it needs. Check the pending section for questions to clarify or requests to retry.
4. **Work through a row** — Inspect the source, ask a question or mark progress. Switch to Graph to follow connections. Both views share your marks and checks. To withdraw a completed proof, choose the step to uncheck.
5. **Export** — Download a Markdown learning plan in the same Now → Next → Later order.

The browser saves your material and progress locally. Each new goal or example gets a separate workspace, even if you choose it again. Choose **Continue** under **Recent workspaces** to reopen a saved copy. **Resume** imports an older v1 backup into a new workspace. If saving fails, keep the tab open and use **Retry** after resolving the storage warning.

## How it works

```mermaid
flowchart LR
  M["Material: PDF / MD / TXT"] --> T["POST /targets"]
  T --> G{"Confirm goal"}
  G --> P["POST /expand (mode = plan)"]
  P --> V["Validate, prune, reattach orphans"]
  V --> C["Citation verification: verbatim + semantic judge"]
  C --> S["Study Plan and Graph"]
  S --> Q{"Expand or ask a question"}
  Q --> E["POST /expand (mode = children)"]
  E --> V
  S --> X["Export Now / Next / Later to Markdown"]
```

- `/targets` extracts up to three decomposable goals along with reasons and confidence scores.
- `plan` mode returns a compact tree (`key` / `parent` / `main`) in the first call. Backward can make up to two follow-up requests to reach three prerequisite layers. You can mark progress while it builds.
- Source-backed nodes normally require a verbatim quote from the material (at least 24 characters) and a semantic support check; partial support is multiplied by `0.7`.
- Nodes without a valid quote are either labeled as external knowledge or pruned, with orphaned descendants automatically reattached to the nearest surviving ancestor.
- When a node cannot be decomposed further, an explanation frame (*what / why / how*) takes over instead of hitting a dead end.

## Quick start

Requires **Node 20.19+ or 22.12+**.

```bash
git clone https://github.com/Korotomx/TRIAL.git
cd TRIAL
npm install
npm run dev
```

Open http://localhost:5173.

> The dev server proxies `/functions` to the public deployment, so `npm run dev` spends the hosted demo's quota. The hosted demo uses a server-side key stored in Qoder Sites Secrets; it is never sent to the browser. For regular use, deploy your own `functions/`, set your own `LLM_API_KEY`, and update the proxy target in `vite.config.ts`.

Build for production:

```bash
npm run build
```

The backend is a Deno entrypoint (`functions/app/index.ts`, `Deno.serve`) running as a Qoder Sites Function; it is not started by `npm run dev`.

## Configuration

Keys are read server-side only (never shipped to the browser). Set the following secrets in Qoder Sites Functions:

| Secret | Required | Purpose |
|---|---|---|
| `LLM_API_KEY` | Yes | OpenAI-compatible API key |
| `LLM_BASE_URL` | Yes | API base URL |
| `LLM_MODEL` | Yes | Primary model |
| `LLM_JUDGE_MODEL` | No | Faster model for citation judging (falls back to `LLM_MODEL`) |
| `RATE_LIMIT_BYPASS` | No | Value for the `x-internal-key` header to bypass rate limits |

Optional rate-limit overrides: `RATE_TARGETS_PER_HOUR=10`, `RATE_TARGETS_PER_DAY=30`,
`GLOBAL_TARGETS_PER_DAY=150`, `RATE_EXPAND_PER_HOUR=60`, `RATE_EXPAND_PER_DAY=200`,
`GLOBAL_EXPAND_PER_DAY=600`, `RATE_FIGURES_PER_HOUR=20`.

## Deploy

1. Run `npm run build` — output is written to `dist/`.
2. Publish `dist/` and `functions/` to Qoder Sites.
3. Configure the secrets above, then verify `/functions/v1/app/health`, `/targets`, and `/expand`.
4. Open the public URL in an incognito window and verify the layout at a 390px viewport width.

## Tests

Run `npm run typecheck` for TypeScript and `npm run check` for all 23 offline Node checks. Each check runs in a separate process. The suite runs to completion and exits nonzero if any check fails.

Run individual checks as needed. The CDP and live smoke tests require separate commands.

```bash
npm run check:controller # session cancellation, exact retries, material revisions and initial depth
npm run check:learning-state # manual mastery, derivation, undo, reset and initial build
npm run check:evidence-budget # evidence branches, frame roles, shared limits and drop counts
npm run check:plan     # plan mode: 3-layer spine, orphan reattachment, cycles, external nodes
npm run check:frame    # explanation-frame fallback
npm run check:verify   # citation verification
npm run check:expand   # main expansion path
npm run check:rate     # rate limiting
npm run check:ui       # mini graph, 390px layout and reduced motion (CDP)
npm run smoke:live     # public smoke test
```

Run `npm run check:ui` on Windows with Google Chrome installed and the local dev server running at `http://localhost:5173/` (override with `UI_URL`).

`dev/live-e2e.mjs` requires a **headed** Chrome instance, as the Qoder gateway blocks headless browsers.

## Project layout

```
src/            React app: canvas, nodes, inspector, landing page, export
functions/app/  Deno functions: targets, expand, verification, rate limiting
dev/            Local checks and live smoke scripts
evidence/       Screenshots, build and deploy logs
```

## Limits

- **Conservative citation checks:** Strict verification can occasionally drop valid nodes. Orphans are reattached automatically, though the resulting tree may not be perfect.
- **External knowledge:** Nodes labeled as external do not come from the uploaded material.
- **Scope:** Backward maps prerequisite dependencies; it does not evaluate whether an argument itself is sound.
- **Stateless backend:** No user accounts or database. Rate limits act as anti-abuse counters stored in memory per function instance.

## Troubleshooting

- **`403 BOT_DETECTED`** — The Qoder gateway blocks headless browsers; run live tests with headed Chrome.
- **`500` from `/targets` or `/expand`** — Verify that `LLM_API_KEY`, `LLM_BASE_URL`, and `LLM_MODEL` are configured in Function secrets.
- **`/functions/...` returns `404` locally** — Ensure the Vite proxy target in `vite.config.ts` points to a deployed Qoder Sites instance.

## Credits

- Hero: after Van Gogh, *The Starry Night*, 1889 · public domain.
- Fonts: Silkscreen, JetBrains Mono, Inter, Great Vibes via `@fontsource`.
- Built and deployed with Qoder Sites.

---

<sub>Models: any OpenAI-compatible endpoint via `LLM_MODEL`; development was driven by DeepSeek Flash 4.1 and Qwen 3.8.</sub>
