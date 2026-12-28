<div align="center">

# Backward

**Don't start at chapter one. Start from the goal.**

Turn any paper, lecture note, or transcript into a study plan backed by a prerequisite graph.

<p><strong>No install. No login. Run it locally, or open the hosted demo when access is available.</strong></p>

<a href="https://prereq-graph-za77za4aexl.qoder.zone/"><img alt="Open the hosted demo" src="https://img.shields.io/badge/Hosted%20Demo-restricted%20access-8B5CF6?style=for-the-badge" /></a>

<p><a href="https://prereq-graph-za77za4aexl.qoder.zone/">Hosted Demo</a> · <a href="https://github.com/Korotomx/TRIAL/issues/new/choose">Get Help / Report an Issue</a> · <a href="DEPLOY.md">Deploy notes</a> · <a href="docs/DEVELOPMENT.md">Developer docs</a></p>

<sub><strong>Hosted demo status:</strong> currently restricted to invited users while model-cost controls stay in place. The code on <code>main</code> includes the latest LLM budget, pause-switch, and request-guard hardening; run your own copy with the <a href="#self-host-it">Self-host</a> steps below to try it without an account.</sub>

<sub>Built for the 2026 Qoder University Creativity Competition · StudyHack track</sub>

![status](https://img.shields.io/badge/status-beta-orange)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![Deno](https://img.shields.io/badge/Deno-Functions-000000?logo=deno&logoColor=white)

<img src="evidence/landing-1440.png" alt="Backward landing page" width="100%" />

</div>

## Try it now

1. Open the **[Hosted Demo](https://prereq-graph-za77za4aexl.qoder.zone/)** if you have access (currently restricted to invited users) — or run your own copy with the **[Self-host it](#self-host-it)** steps; no account is needed either way.
2. Need material? Open **Built-in examples** under the text box and pick one (no API call needed), or paste any paper abstract / lecture notes / transcript.
3. Press **Extract targets**, choose a goal, then **Build the graph**. You land on **Study Plan** with what to learn now, next, and later.

Your material and progress stay in your browser's local storage; each new goal gets its own workspace under **Recent workspaces**. The only outbound request is to the LLM endpoint configured by the site owner.

## What you get

| | |
|---|---|
| **Study Plan first** | After picking a goal you see Now / Next / Later rows with concrete blockers instead of guessing where to start on a graph. |
| **Derivation chain** | Every edge answers *"why is this needed?"*—no warrant, no edge. |
| **Source-anchored** | Verbatim quote matching paired with a semantic judge; partial support is discounted. External knowledge is explicitly labeled, never fabricated as a quote. |
| **Expandable** | Expand a Study Plan row to see its prerequisites, ask a focused question, or open the same item in Graph. |
| **Knows when to stop** | Atomic facts, vague goals, and unsupported claims receive explicit states instead of forced decomposition. |
| **Explanation frame fallback** | When a node cannot be broken down further, it expands into a *what / why / how* frame with explanatory edges. |
| **No login** | Open the link, paste a paper, and go. Responsive down to 390px. |

## See it

**Study Plan** opens by default; **Graph** shows the same state as an interactive dependency map. The view switch remembers your choice in this browser.

![Backward study plan view](evidence/study-plan-1440.png)

![Backward graph view](evidence/graph-1440.png)

<p align="center"><img src="evidence/study-plan-390.png" alt="Backward study plan at 390px" width="320" /></p>

## Use it in five steps

1. **Add material** — Paste text, load a built-in example, or upload a `.pdf`, `.md`, or `.txt` file (up to 400k characters or 120 PDF pages).
2. **Pick a goal** — Choose from up to three suggested targets or write your own.
3. **Start with Now** — Study Plan groups prerequisites into Now, Next and Later. Each blocked item lists what it needs. Check the pending section for questions to clarify or requests to retry.
4. **Work through a row** — Inspect the source, ask a question or mark progress. Switch to Graph to follow connections. Both views share your marks and checks. To withdraw a completed proof, choose the step to uncheck.
5. **Export** — Download a Markdown learning plan in the same Now → Next → Later order.

If saving fails, keep the tab open and use **Retry** after resolving the storage warning. **Resume** imports an older v1 backup into a new workspace.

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

## How it works

```mermaid
flowchart LR
  M["Material: PDF / MD / TXT / example"] --> T["POST /targets"]
  T --> G{"Confirm goal"}
  G --> P["POST /expand (mode = plan)"]
  P --> V["Validate, prune, reattach orphans"]
  V --> C["Citation verification: verbatim + semantic judge"]
  C --> S["Study Plan (default) and Graph"]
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

## Self-host it

Backward is an online web app: a static React build plus a Deno function. To run your own copy:

1. Run `npm run build` — output is written to `dist/`.
2. Publish `dist/` and `functions/app/` to [Qoder Sites](https://qoder.zone/) (or any host that serves static files and Deno functions). The function directory must be the one containing `index.ts` (`webDirectory=dist`, `functionDirectory=functions/app`).
3. Configure the secrets below, then verify `/functions/v1/app/health`, `/targets`, and `/expand`.
4. Open the public URL in a private window and check the layout at 390px width.

Detailed deploy notes and rollback history live in [DEPLOY.md](DEPLOY.md). Manual local development (Node 22.18+, Deno, `.env`, tests) is in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

### Configuration

Keys are read server-side only and never shipped to the browser. In Qoder Sites set them as Functions secrets (their values also map to `.env` for local development):

| Secret | Required | Purpose |
|---|---|---|
| `LLM_API_KEY` | Yes | OpenAI-compatible API key |
| `LLM_BASE_URL` | Yes | API base URL |
| `LLM_MODEL` | Yes | Primary model |
| `LLM_JUDGE_MODEL` | No | Faster model for citation judging (falls back to `LLM_MODEL`) |
| `LLM_MAX_TOKENS` | No | Output token cap per upstream attempt (default 3000) |
| `LLM_MAX_ATTEMPTS_PER_REQUEST` | No | Upstream attempts per request, including fallback, repair, judging, frame and forced external generation (default 12) |
| `LLM_DAILY_TOKEN_BUDGET` | No | Estimated tokens per instance per 24 hours (default 500000) |
| `LLM_DAILY_CALL_BUDGET` | No | Upstream attempts per instance per 24 hours (default 300) |
| `LLM_DISABLED` | No | Set to `1` or `true` to pause targets, expand and figures (default off) |
| `ALLOWED_ORIGINS` | No | Comma-separated additional exact origins, including scheme and port if applicable (default empty) |

Use positive integers for the four budget settings. Each attempt reserves the prompt character count plus the output cap before sending. A reported `usage.total_tokens` replaces that estimate. A request that cannot fit receives `429 budget_exhausted` with `Retry-After`. The 24-hour window starts with the first attempt. Counters live in memory, reset on restart and are independent across instances.

POST requests require `application/json` and at most 2,000,000 bytes. Browsers must use the same origin or an explicitly allowed origin. Local loopback hosts may use different loopback ports. Clients without an Origin header are accepted.

Optional rate-limit overrides: `RATE_TARGETS_PER_HOUR=10`, `RATE_TARGETS_PER_DAY=30`,
`GLOBAL_TARGETS_PER_DAY=150`, `RATE_EXPAND_PER_HOUR=60`, `RATE_EXPAND_PER_DAY=200`,
`GLOBAL_EXPAND_PER_DAY=600`, `RATE_FIGURES_PER_HOUR=20`.

## Checks

```bash
npm run typecheck && npm run check && npm run build
node dev/model-output-check.mjs      # prompt/relation regression (included in npm run check)
npm run smoke:live -- https://prereq-graph-za77za4aexl.qoder.zone --expect-version backward
node dev/real-e2e.mjs                # full real-endpoint flow against local functions server + .env
node dev/real-stub.mjs               # deterministic stub + local Deno launcher (HTTP path)
```

`dev/real-e2e.mjs` defaults to `BASE_URL=http://127.0.0.1:8787`; start the local functions server first. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for individual checks and environment details.

## Troubleshooting & help

- **Hosted demo requires access** — The hosted demo is currently restricted to invited users to protect the owner's model quota; run locally via the Self-host steps or use the source locally.
- **`403 BOT_DETECTED`** — The Qoder gateway blocks headless browsers; run live tests with headed Chrome.
- **`503` from `/targets` or `/expand`** — Check `/functions/v1/app/health`. `llmConfigured` indicates whether the three required settings are present. `llmEnabled` indicates whether the pause switch is off. Health stays available during a pause.
- **`/functions/...` returns `404` locally** — Ensure the Vite proxy target points to a deployed instance or your local functions server.
- **Something else** — [Open an issue](https://github.com/Korotomx/TRIAL/issues/new/choose) with the URL, browser, what you pasted, and any console error. A bug-report template asks for exactly that.

## Limits

- **Conservative citation checks:** Strict verification can occasionally drop valid nodes. Orphans are reattached automatically, though the resulting tree may not be perfect. When the judge returns no verdict, citations stay marked `unchecked` instead of blocking the node.
- **External knowledge:** Nodes labeled as external do not come from the uploaded material.
- **Scope:** Backward maps prerequisite dependencies; it does not evaluate whether an argument itself is sound.
- **Stateless backend:** No user accounts or database. Rate limits act as anti-abuse counters stored in memory per function instance.

## Credits

- Hero: after Van Gogh, *The Starry Night*, 1889 · public domain.
- Fonts: Silkscreen, JetBrains Mono, Inter, Great Vibes via `@fontsource`.
- Built and deployed with Qoder Sites. Visual style: this repo follows the open-source web-app pattern from our user-layer research (stable demo URL, deploy notes, screenshots and five usage steps) — not a desktop installer.

---

<sub>The live demo runs on any OpenAI-compatible endpoint via `LLM_MODEL`; the current deployment is configured for DeepSeek Flash (`deepseek-flash`).</sub>
