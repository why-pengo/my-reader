# my-reader — run `make` for the targets.
#
# On a Mac, everything here runs in the dev VM: `vm make check`, never natively.
# `make check` is Docker-free on purpose: it is the verify step of every Delegable issue,
# and the builder's sandbox has no Docker.

.DEFAULT_GOAL := help

# pwd -P, not pwd: ~/workspace is a symlink, and compose resolves relative binds against the
# unresolved path, which does not exist in the VM. docker-compose.yml binds ${PROJECT_ABS}.
PROJECT_ABS := $(shell pwd -P)
export PROJECT_ABS

PYTHON ?= python3
VENV   := .venv
BIN    := $(VENV)/bin
WEB    := web
NPM_BIN := $(WEB)/node_modules/.bin
PY_SRC := src tests

# uv installs exactly what uv.lock lists; --locked fails when it doesn't match pyproject.toml.
# A uv on PATH is used if it meets required-version in pyproject.toml: Hermes's sandbox lets
# only its own copy reach PyPI. Otherwise this version goes in a venv of its own inside .venv,
# where uv sync can't prune it.
# Keep it the same as the Dockerfiles'.
UV_VERSION := 0.14.0
UV_VENV    := $(VENV)/.uv
UV_MIN     := $(shell sed -n 's/^required-version = ">=\(.*\)"$$/\1/p' pyproject.toml)
UV         := $(or $(shell printf '%s\n' "$(UV_MIN)" "$$(uv --version 2>/dev/null | cut -d' ' -f2)" \
	| sort -VC && command -v uv),$(UV_VENV)/bin/uv)
export UV_PYTHON_DOWNLOADS := never
export UV_LINK_MODE := copy

# Ports as compose resolves them: the environment first, then .env, then the block default.
env-val = $(strip $(shell [ -f .env ] && grep -E '^$(1)=' .env | tail -1 | cut -d= -f2- | tr -d '[:space:]'))
WEB_PORT ?= $(or $(call env-val,WEB_PORT),13020)
API_PORT ?= $(or $(call env-val,API_PORT),13021)

BLUE   := \033[34m
GREEN  := \033[32m
YELLOW := \033[33m
RED    := \033[31m
NC     := \033[0m

.PHONY: help venv uv install install-dev install-e2e lock lock-upgrade setup up down logs build ports-check \
	format format-check lint lint-py lint-web lint-css check test test-py test-web test-verbose test-cov \
	e2e ci clean clean-all

##@ Help

help: ## show this list
	@awk 'BEGIN {FS = ":.*## "} \
		/^##@/ { printf "\n$(GREEN)%s$(NC)\n", substr($$0, 5) } \
		/^[a-zA-Z0-9_-]+:.*## / { printf "  $(BLUE)%-14s$(NC) %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo

##@ Environment

venv: ## create .venv (run `vm dev-shadow` once first, in a new checkout)
	@test -x $(BIN)/python || { printf "$(BLUE)Creating $(VENV)...$(NC)\n"; $(PYTHON) -m venv $(VENV); }

uv: venv
	@test -x "$(UV)" || { printf "$(BLUE)Installing uv $(UV_VERSION)...$(NC)\n"; \
		$(BIN)/python -m venv --clear $(UV_VENV) && $(UV_VENV)/bin/pip install -q uv==$(UV_VERSION); }

# --inexact leaves the dev tools alone if install-dev ran first.
install: uv ## install the API's runtime dependencies
	@$(UV) sync -q --locked --inexact
	@printf "$(GREEN)Installed$(NC) the API\n"

install-dev: uv ## install everything make check needs: Python dev tools and the web app
	@$(UV) sync -q --locked --extra dev
	@cd $(WEB) && npm ci --no-audit --no-fund
	@printf "$(GREEN)Installed$(NC) Python dev tools and Angular $$(cd $(WEB) && node -p 'require("@angular/core/package.json").version')\n"

install-e2e: install-dev ## add Playwright's Chromium and WebKit (the iPad) with their system libraries
	@cd $(WEB) && npx playwright install --with-deps chromium webkit

lock: uv ## refresh uv.lock after changing pyproject.toml, a version bump included
	@$(UV) lock

lock-upgrade: uv ## move every locked Python package to its newest version
	@$(UV) lock --upgrade

setup: install-dev ## first-time setup: dev tools, web app, .env
	@test -f .env || { cp .env.example .env; printf "$(YELLOW)Created .env from .env.example$(NC)\n"; }

##@ Application

up: ports-check ## start the dev stack (web on 13020, api on 13021)
	@printf "$(BLUE)Starting the dev stack...$(NC)\n"
	@docker compose up -d --build --wait
	@printf "$(GREEN)Up:$(NC) http://localhost:$(WEB_PORT)  api http://localhost:$(API_PORT)/api/docs\n"

ports-check: ## fail loudly if another process holds the stack's ports
	@if [ -n "$$(docker compose ps -q 2>/dev/null)" ]; then exit 0; fi; \
	for p in $(WEB_PORT) $(API_PORT); do \
		if ss -ltnH "sport = :$$p" 2>/dev/null | grep -q .; then \
			printf "$(RED)Port $$p is in use:$(NC)\n"; ss -ltnpH "sport = :$$p"; \
			printf "Free it, or set WEB_PORT/API_PORT in .env.\n"; exit 1; \
		fi; \
	done

down: ## stop the dev stack
	@docker compose down

logs: ## follow the dev stack's logs
	@docker compose logs -f

build: ## production build of the web app into web/dist/
	@cd $(WEB) && npx ng build

##@ Code Quality

format: ## format Python (ruff imports, then black)
	@$(BIN)/ruff check --select I --fix $(PY_SRC)
	@$(BIN)/black -q $(PY_SRC)
	@printf "$(GREEN)Formatted$(NC)\n"

format-check: ## fail if any Python file is unformatted
	@$(BIN)/black --check -q $(PY_SRC)

lint: lint-py lint-web lint-css ## ruff, angular-eslint and stylelint

lint-py:
	@$(BIN)/ruff check $(PY_SRC)

lint-web:
	@cd $(WEB) && npx ng lint

lint-css:
	@cd $(WEB) && npm run -s lint:css

check: format-check lint test ## everything a PR must pass; Docker-free (the Delegable verify)
	@printf "$(GREEN)check passed$(NC)\n"

##@ Testing

test: test-py test-web ## pytest and the web app's Vitest tests

test-py:
	@$(BIN)/pytest -q

test-web:
	@cd $(WEB) && npm test -s

test-verbose: ## pytest with full output
	@$(BIN)/pytest

test-cov: ## pytest with coverage, report in htmlcov/
	@$(BIN)/pytest --cov=my_reader --cov-report=html --cov-report=term

e2e: ## Playwright against a local api (13023) and web (13024); needs install-e2e
	@cd $(WEB) && npx playwright test

ci: check ## what CI runs (e2e is its own CI job)

##@ Cleanup

clean: ## remove caches and build output
	@rm -rf .pytest_cache .ruff_cache htmlcov .coverage $(WEB)/dist $(WEB)/.angular \
		$(WEB)/test-results $(WEB)/playwright-report
	@find src tests -name __pycache__ -type d -prune -exec rm -rf {} +
	@printf "$(GREEN)Clean$(NC)\n"

clean-all: clean ## also remove the dev stack's volumes (asks first)
	@printf "$(RED)This removes the dev stack's volumes. Continue? [y/N] $(NC)"; \
		read ans; [ "$$ans" = y ] || { echo "Aborted."; exit 1; }
	@docker compose down -v
