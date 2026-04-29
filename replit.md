# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally
- `pnpm --filter @workspace/scripts run sync` — sync the workspace to the GitHub repo (uses `GITHUB_TOKEN`; defaults: owner `cortex-maeketplace`, repo `cortex-marketplace`, branch `main`; override via `GITHUB_OWNER` / `GITHUB_REPO` / `GITHUB_BRANCH`)
- `pnpm --filter @workspace/scripts run sync:watch` — long-running watcher that polls the workspace every `SYNC_POLL_MS` (default 15000ms) and pushes only changed files; runs as the `GitHub Sync Watcher` workflow

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
