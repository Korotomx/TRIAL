# Development

Backward is an online web app: a React/Vite frontend in `src/` and a Deno
function in `functions/app/`. Normal users just open the live demo; this guide
is for development, self-hosting, and running the checks.

## Local setup

Requires **Node 22.18+** (the checks import `.ts` files directly via Node's built-in type stripping) and [Deno](https://docs.deno.com/runtime/getting_started/installation/).

```bash
npm ci
cp .env.example .env    # fill in LLM_API_KEY, LLM_BASE_URL, LLM_MODEL
```

Start the local functions server and the web UI:

```bash
deno run --allow-net --allow-env --allow-read --env-file=.env functions/app/serve.ts   # API on :8787
TRIAL_FUNCTIONS_URL=http://127.0.0.1:8787 npm run dev                                # UI on :5173
```

Without `TRIAL_FUNCTIONS_URL`, `npm run dev` proxies `/functions` to the public
demo deployment and spends that demo's quota. Production builds with
`npm run build` write to `dist/`. `functions/app/index.ts` is the Qoder Sites
entrypoint; `functions/app/serve.ts` is the same handler with a local port.

## Checks

```bash
npm run typecheck   # tsc -b
npm run check       # 23 isolated offline Node checks, aggregated exit code
npm run build       # typecheck + production bundle
```

CI runs the same three commands on Node 22 and 24. Individual checks:

```bash
npm run check:controller      # session cancellation, exact retries, material revisions, initial depth
npm run check:learning-state  # manual mastery, derivation, undo, reset, initial build
npm run check:evidence-budget # evidence branches, frame roles, shared limits, drop counts
npm run check:plan            # plan mode: 3-layer spine, orphan reattach, cycles, external nodes
npm run check:frame           # explanation-frame fallback
npm run check:verify          # citation verification
npm run check:expand          # main expansion path
npm run check:rate            # rate limiting
npm run check:model-output    # prompt relation rules (requires vs supports, children parent edges) + export path
npm run check:ui              # mini graph, 390px layout and reduced motion (CDP)
npm run smoke:live            # public smoke test
```

### Real-endpoint acceptance

With `.env` configured and the local functions server running on `:8787`:

```bash
node dev/real-e2e.mjs     # targets -> plan rounds -> children/focus -> error paths -> export
node dev/real-stub.mjs    # deterministic local OpenAI-compatible stub + real Deno handler over HTTP
```

`dev/real-e2e.mjs` accepts `BASE_URL` (default `http://127.0.0.1:8787`) and writes evidence under `.scratch/trial-live-acceptance/`. `dev/real-stub.mjs` needs no credentials and can also be run with `--direct` for an in-process Deno check.

`npm run check:ui` runs on Windows with Google Chrome installed and the local
dev server at `http://localhost:5173/` (override with `UI_URL`).
`dev/live-e2e.mjs` requires a **headed** Chrome instance, as the Qoder gateway
blocks headless browsers.

## Project layout

```
src/            React app: study plan, graph canvas, inspector, landing, persistence
functions/app/  Deno functions: targets, expand, validate, budget, verification, links, rate limit
dev/            Offline checks and CDP/live smoke scripts
evidence/       Screenshots, build and deploy logs
docs/           Developer notes
```

The shared contract between frontend and Deno function lives in
`functions/app/contract.ts` (enums, limits, edge predicates, guards). Keep the
function directory self-contained for Qoder Sites uploads.
