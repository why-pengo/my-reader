# my-reader: notes for agents

A dark-mode, OpenDyslexic reader for my own PDFs and markdown. The plan is the story
why-pengo/my-reader#1; each sub-issue is one branch.

## Layout

| Path | What |
| --- | --- |
| `src/my_reader/` | FastAPI app (`main.py`), settings (`config.py`). Every route is under `/api` |
| `tests/` | pytest; `client` and `data_dir` fixtures in `conftest.py` |
| `web/` | Angular 22: standalone, zoneless, signals, Material. One stylesheet, `web/src/styles.scss` |
| `web/e2e/` | Playwright; starts its own api (13023) and web (13024) |
| `docs/design.md` | the visual spec: palettes, reading settings, reader, library, PDF view |
| `data/` | runtime data in dev (`DATA_DIR`), ignored |

## Commands

On a Mac, run them in the dev VM: `vm make check`. Never natively.

- `make check` — black, ruff, angular-eslint, stylelint, pytest, Vitest. Docker-free: the Delegable verify.
- `make e2e` — Playwright, Chromium and WebKit (iPad). Needs `make install-e2e` once.
- `make up` / `make down` — the dev stack: web on 13020, api on 13021. `make up` preflights the ports; set `WEB_BIND=0.0.0.0` in `.env` to open it from the Mac or iPad.

## Python packages

`uv.lock` holds the exact versions. The images, `make install-dev` and CI install only those,
and fail when it doesn't match `pyproject.toml`. uv itself needs no setup.

- After changing the dependencies in `pyproject.toml`: `make lock`. For newer versions:
  `make lock-upgrade`. Commit `uv.lock` with the change.
- **A version bump needs `make lock` too:** the lock file records my-reader's own version.

## Rules

- **Bind mounts use `${PROJECT_ABS}`**, never `./`. `~/workspace` is a symlink; compose
  resolves `./` against the unresolved path, which does not exist inside the VM, and
  silently mounts an empty directory. The Makefile exports `PROJECT_ABS` (`pwd -P`).
- **No component styles.** Components have no `styleUrl` or `styles`; the schematic default is
  `style: none`. Class names are BEM; `make lint` fails otherwise.
- **Signals for state, signal forms for forms.** No NgModules, no `zone.js`.
- **No real books in the repo**, which is public. Synthetic fixtures only.
- **Tests never call the network** or download Docling models.
- **Ports:** dev block 13020–13029 (13020 web, 13021 api, 13023/13024 e2e); prod 14040–14049.
