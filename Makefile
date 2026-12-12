.PHONY: help setup dev-db dev-backend dev-frontend gen-api lint typecheck test check

help:
	@echo "Carlin-Dash Development Commands:"
	@echo "  make setup         - Install backend (uv) and frontend (pnpm) dependencies"
	@echo "  make dev-db        - Start local MongoDB 7 via Docker Compose"
	@echo "  make dev-backend   - Run FastAPI backend with hot reload (:8000)"
	@echo "  make dev-frontend  - Run Vite frontend dev server (:5173)"
	@echo "  make gen-api       - Regenerate frontend TypeScript types from OpenAPI"
	@echo "  make check         - Run all linters, strict typechecks, and unit tests"

setup:
	cd backend && uv sync
	cd frontend && pnpm install

dev-db:
	docker compose up -d mongodb

dev-backend:
	cd backend && uv run uvicorn carlin_dash.main:app --app-dir src --reload --reload-dir src --host 127.0.0.1 --port 8000

dev-frontend:
	cd frontend && pnpm dev

gen-api:
	cd frontend && pnpm gen:api

lint:
	cd backend && uv run --no-sync ruff check src tests
	cd frontend && pnpm lint

typecheck:
	cd backend && uv run --no-sync mypy src
	cd frontend && pnpm typecheck

test:
	cd backend && uv run --no-sync pytest

check: lint typecheck test
