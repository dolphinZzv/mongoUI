SHELL := /bin/bash

BIN     ?= bin/mongoui
ADDR    ?= :8080
DATA    ?= data
MONGO   ?= mongodb://127.0.0.1:27017
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)

.PHONY: help install build frontend backend gen run dev dev-backend dev-frontend test test-unit test-e2e test-e2e-smoke docs-screenshots check-fast check fmt fmt-check vet tidy clean docker-mongo seed install-hooks sync-version

help: ## Show available targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## Install front-end dependencies
	cd frontend && pnpm install

frontend: ## Build the front-end and stage it for embedding
	cd frontend && VITE_APP_VERSION=$(patsubst v%,%,$(VERSION)) pnpm run build
	find backend/web/dist -mindepth 1 ! -name .gitkeep -delete
	cp -r frontend/dist/. backend/web/dist/
	./scripts/gzip-assets.sh backend/web/dist

backend: frontend ## Compile the Go server (always embeds a fresh front-end)
	@mkdir -p bin
	cd backend && go build -ldflags "-X main.version=$(VERSION)" -o ../$(BIN) .

sync-version: ## Sync frontend/package.json version to the current git tag
	./scripts/sync-version.sh

build: ## Build everything into a single self-contained binary (scripts/build.sh)
	./scripts/build.sh

gen: ## Rebuild the front-end into backend/web/dist via go:generate
	cd backend && go generate ./...

run: build ## Build then run the production server
	./$(BIN) -addr $(ADDR) -data $(DATA)

dev: ## Run backend + Vite dev server together (scripts/dev.sh)
	./scripts/dev.sh

dev-backend: ## Run the API with live reload disabled (Vite proxies /api here)
	cd backend && go run . -addr :8080 -data ../$(DATA)

dev-frontend: ## Run the Vite dev server
	cd frontend && pnpm run dev

test: ## Run Go tests
	cd backend && go test ./...

test-unit: ## Run fast unit tests without MongoDB
	cd backend && MONGOUI_TEST_MONGO_URI= go test ./...
	cd frontend && pnpm run typecheck && pnpm run test

test-e2e: ## Run Playwright E2E tests (requires MongoDB)
	cd frontend && pnpm run test:e2e

test-e2e-smoke: ## Run critical @smoke Playwright E2E tests
	cd frontend && pnpm run test:e2e:smoke

docs-screenshots: ## Regenerate README screenshots using the real UI and LongCat AI
	./scripts/capture-readme-screenshots.sh

check-fast: ## Run gofmt check, Go vet/unit tests, and frontend typecheck/unit tests
	./scripts/check-fast.sh

check: check-fast ## Run fast checks plus the production front-end build
	cd frontend && pnpm run build

fmt: ## Format Go sources
	cd backend && gofmt -w .

fmt-check: ## Check Go formatting without modifying files
	@test -z "$$(gofmt -l backend)" || (echo "gofmt required; run make fmt" >&2; exit 1)

vet: ## Run go vet
	cd backend && go vet ./...

tidy: ## Tidy Go modules
	cd backend && go mod tidy

clean: ## Remove build artifacts
	rm -rf bin frontend/dist data
	find backend/web/dist -mindepth 1 ! -name .gitkeep -delete

docker-mongo: ## Start a disposable MongoDB for local development
	docker run --rm -d --name mongoui-mongo -p 27017:27017 mongo:8

seed: ## Seed demo collections into a local MongoDB (MONGO=...)
	cd backend && go run ./cmd/seed -uri "$(MONGO)"

install-hooks: ## Install the repository pre-commit hook
	mkdir -p .git/hooks
	cp .githooks/pre-commit .git/hooks/pre-commit
	chmod +x .git/hooks/pre-commit
