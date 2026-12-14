---
name: Delegable task
about: A task handed to hermes-dev-agent. The hand-off rules are part of the body.
title: ""
labels: ["Delegable", "Needs refining"]
---

## Problem

<!-- What is wrong or missing, with file:line. No implementation design — the acceptance
     criteria are the spec. -->

## Scope

- <what this change covers — and, if it helps, what it does not>

## Acceptance criteria

<!-- Each one a testable statement, worded like a test name: "a match with no duration
     renders an em dash", not "handle nulls". Swap Needs refining for Refined once every
     criterion reads that way. -->

- [ ] <a testable statement, worded like a test name>

---

<!-- hermes-handoff:start — canonical copy in why-pengo/hermes-dev-agent
     templates/delegable.md. Do not edit here; `make delegable-setup` compares it. -->
## Hand-off

The rules below are the same on every delegable issue. They are part of the task; follow
them as written, together with the repo rules after them.

**In Buzz.** An issue labelled `In Buzz` is being worked in a Buzz thread. Work it only when
that thread asked you to; asked anywhere else, stop and say it is taken.

**Start.** Read this issue in full; it is the spec and it is complete. Then:

```
git checkout develop && git pull origin develop
git checkout -b issue-NNN-<slug>
```

**Delegate and verify.** Delegate the implementation to a worker on the configured
delegation rail; you plan and review, you do not write it yourself. Do not accept the
worker's report as a result — run the checks yourself and paste their real output. If the
rail is unreachable, stop and say so; do not fall back to doing the work directly.

**Brief the worker small.** One deliverable per dispatch; tests and implementation are
separate dispatches. An implementation dispatch is at most about 300 changed lines; split a
bigger one. If a worker stops or loops, re-brief a smaller piece; never finish it yourself.
Every brief gives exact file paths and numbered edits, and says:
- Add files by name. Never `git add -A` or `git add .`.
- An implementation dispatch never edits a test file.
- End with a clean tree and a passing verify, or stop and report.
- End by pasting `git status --short`, `git diff --stat develop` and the verify output.
- Tag every commit with this dispatch's route: end the subject with the route's tag and
  add its `Route:` trailer, both from the route's description.

**Stop rather than invent.** These outrank any instruction to finish, and go in every brief
you give a worker:
- If a check fails because the spec is wrong, stop and report the conflict on this issue.
  Never report a failing check as passing.
- If a tool or network call is blocked, stop and report the exact error. Never hand-write
  generated files: lockfiles, scaffolds, build output.
- Paste the real output of every verify command. A summary is not evidence.

**Tests first, one per criterion.** Write a test for each acceptance criterion, named after
it, and commit them before the implementation. A criterion with no test of its own is not
done. Do not weaken a criterion to fit what was built; if one cannot be met as written, say
so in your report.

**Never commit under `.github/workflows/`.** Your token has no `Workflows` permission, so
GitHub rejects the whole push. If the issue asks for a workflow, write it and its test, leave
the file untracked, and paste its contents in your report; the reviewer commits it.

**Report — on this issue, nowhere else.**
1. Push the branch.
2. Comment on **this issue** with the branch name, which test covers which criterion, and
   the real output of the verify command in the repo rules.
3. Add the `Needs review` label to **this issue**. Keep `Refined`.

**Do not file a separate issue for the hand-off.** A review issue is one no pull request
will ever close, so its `Needs review` label outlives the work while this issue's state
goes stale. **Do not open a pull request** — your token has no `pull_requests` scope.
Claude reviews the branch, opens the PR with `Closes` pointing here, and answers its review
comments.
<!-- hermes-handoff:end -->

## Repo rules

<!-- Rules for this repo only. `make delegable-setup` requires a **Verify.** line. -->

**Verify.** `make install-dev && make check`

**Python 3.14, Black + Ruff at line length 100.** All tool config lives in `pyproject.toml`.

**Angular: latest stable, standalone, zoneless, signals.** No NgModules, no `zone.js`, state in
signals, forms in signal forms (`@angular/forms/signals`). All CSS in `web/src/styles.scss` with
BEM class names, checked by stylelint; no component styles. Unit tests are Vitest
(`web/src/**/*.spec.ts`); browser tests are Playwright (`web/e2e/`, `make e2e`).

**No real books in the repo.** It is public. Fixtures are synthetic text and tiny generated
files. Tests never download Docling models or call the network: the converter is behind a
function the tests replace.

**Bind mounts use `${PROJECT_ABS}`**, never `./` — see `AGENTS.md`.
