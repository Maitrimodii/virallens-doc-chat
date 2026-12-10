# AI setup & where the AI was wrong

## Setup

- **Tool:** Claude Code in VS Code.
- **Rules file:** [`CLAUDE.md`](../CLAUDE.md), which holds the project invariants the agent must not break.
- **Process:**
  1. Requirement gathering from the brief: each user quote became a testable requirement.
  2. An implementation plan.
  3. Build in milestones, running typecheck, lint and tests before each commit.

## Log: AI mistakes and how they were caught

### 1. Proposed `rewrites` for the API proxy (Milestone 1)

- **What the AI did:** the implementation plan said to proxy `/api/*` to Express with Next.js `rewrites`, configured from an env var.
- **Why it was wrong:**
  - The project uses Next.js 16. Its bundled docs show rewrites are resolved when the app is built, so the API address would be baked into the Docker image and couldn't be changed per environment.
  - The docs also show that Next 16's `proxy.ts` buffers request bodies and cuts them off at 10 MB. That would silently break 50 MB PDF uploads if an auth proxy were added later.
- **How it was caught:** the generated `AGENTS.md` warns that this Next.js version differs from training data. Reading `node_modules/next/dist/docs/` before writing the config turned up both issues.
- **Fix:** a streaming catch-all route handler (`apps/web/src/app/api/[...path]/route.ts`) that reads `API_INTERNAL_URL` when the server runs. The 10 MB caveat is recorded in `CLAUDE.md` so future agents won't add a `proxy.ts` that covers `/api`.
