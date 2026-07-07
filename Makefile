# Meridian — convenience targets for local development.
#
# Usage: `make <target>`. Requires GNU make (on Windows: Git Bash / WSL, or
# install via `winget install ezwinports.make`).
# Prerequisites: Node 26 and Docker. Ollama is only needed from PR #10.

.PHONY: setup dev db-up db-down migrate test lint models

# First-time setup: install dependencies and start the database.
setup:   ; npm install && docker compose up -d

# Run the server and client dev servers concurrently.
dev:     ; npm run dev

# Start PostGIS in the background (published on host port 5433).
db-up:   ; docker compose up -d

# Stop the database.
db-down: ; docker compose down

# Apply database migrations (the server "migrate" script arrives in PR #2).
migrate: ; npm run -w @meridian/server migrate

# Run all workspace tests.
test:    ; npm test

# Lint the whole repo.
lint:    ; npm run lint

# Pull the local LLM model (requires Ollama; used from PR #10 onward).
models:  ; ollama pull llama3.2:3b
