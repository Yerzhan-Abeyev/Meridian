# Meridian

Meridian is a self-hosted, free **Personal Travel Guide**: pick a destination and
dates, answer a few preference questions, and get a weather outlook, a map with a
suggested day-by-day route, place cards with a grounded "About" blurb, and a local
LLM assistant to refine it all. It runs entirely on your own machine using a PERN
stack (PostgreSQL + PostGIS · Express · React · Node) and a local
[Ollama](https://ollama.com) model — no paid APIs or cloud accounts required.

This repository is an npm-workspaces monorepo with three packages:

- `@meridian/shared` — shared contracts/types used by both server and client.
- `@meridian/server` — the Express API.
- `@meridian/client` — the React (Vite) web app.

> **Status:** early scaffolding. This is the runnable skeleton; features land in
> subsequent PRs.

## Prerequisites

- **Node 26** (see `.nvmrc`)
- **Docker** (for the PostgreSQL + PostGIS database)

## Local setup

```bash
# 1. Install dependencies (npm workspaces)
npm install

# 2. Start the database (PostGIS)
#    NOTE: the database is published on host port 5433 (not the default 5432),
#    because 5432 is already in use on the target machine.
docker compose up

# 3. Start the server and client dev servers together
npm run dev
```

- Server: http://localhost:3001 — health check at `GET /api/health` → `{"status":"ok"}`
- Client (Vite): http://localhost:5173
- Database: `postgres://app:app@localhost:5433/meridian`
- Adminer (optional DB browser): http://localhost:8080

## Common scripts

| Command             | What it does                                      |
| ------------------- | ------------------------------------------------- |
| `npm run dev`       | Run server + client dev servers concurrently      |
| `npm run build`     | Build `shared`, then `server`, then `client`      |
| `npm run test`      | Run all workspace tests (Vitest)                  |
| `npm run lint`      | Lint the whole repo (ESLint)                      |
| `npm run typecheck` | Type-check every package (`tsc --noEmit`)         |

## License

[MIT](./LICENSE)
