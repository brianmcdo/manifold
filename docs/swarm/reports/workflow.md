# Workflow report

status: DONE

## Commands

Working directory: repository root.

| Command | Result |
| --- | --- |
| `docker info` | PASS. exit 0. |
| `npm install --prefix workflow` | PASS. exit 0. 0 vulnerabilities. |
| `node --test workflow/test/workflow.test.js` | FAIL (expected, Task 1). `ENOENT` for `workflow/f/manifold/citation_researcher.flow/flow.yaml`. tests 1, pass 0, fail 1, exit 1. |
| `node --test workflow/test/workflow.test.js` | PASS (Task 1). tests 1, pass 1, fail 0, exit 0. |
| `node --test workflow/test/workflow.test.js` | FAIL (expected, Task 2). Flow test passed. Compose test `ENOENT` for `workflow/docker-compose.yml`. tests 2, pass 1, fail 1, exit 1. |
| `node --test workflow/test/workflow.test.js` | PASS (Task 2). tests 2, pass 2, fail 0, exit 0. |
| `docker pull ghcr.io/windmill-labs/windmill:main` | PASS. Digest `sha256:494a922f17f278028def5cd73380732522aa9aa20118a7a4536738ca56f7ab34`. |
| `node --test --test-name-pattern "compose file" workflow/test/workflow.test.js` | FAIL (expected, Task 4). `ghcr.io/windmill-labs/windmill:main` did not match `/^ghcr\.io\/windmill-labs\/windmill@sha256:[a-f0-9]{64}$/`. tests 1, pass 0, fail 1, exit 1. This command did not start compose. |
| Pin script (`docker pull` + `docker image inspect` `{{json .RepoDigests}}`, then write `workflow/docker-compose.yml`) | PASS. exit 0. Last line `ghcr.io/windmill-labs/windmill@sha256:494a922f17f278028def5cd73380732522aa9aa20118a7a4536738ca56f7ab34`. |
| `node --test workflow/test/workflow.test.js` | PASS (Task 4). tests 3, pass 3, fail 0, skipped 0, exit 0. |

Final suite: 3 pass, 0 fail.

## Image digest

`ghcr.io/windmill-labs/windmill@sha256:494a922f17f278028def5cd73380732522aa9aa20118a7a4536738ca56f7ab34`

Both `windmill_server.image` and `windmill_worker.image` are that reference. The compose file has no `:main`. `db.image` remains `postgres:16`.

`workflow/runs/latest.json` parses as `{"answer":"fixture","citations":["fixture"]}`.

## Files created

- `workflow/package.json`
- `workflow/package-lock.json`
- `workflow/test/workflow.test.js`
- `workflow/f/manifold/citation_researcher.flow/flow.yaml`
- `workflow/docker-compose.yml`
- `workflow/runs/latest.json` (test output)

## Deviation

The integration suite ran once, after the digest pin, and passed. It was not also run earlier against the floating `:main` tag (Task 3 step 2). The Task 4 compose assertion was checked while the file still said `:main`, and that check failed as specified, before the pin.

`ghcr.io/windmill-labs/windmill:main` was pulled before that pin script, and the script pulled it again (`Image is up to date`) and wrote the `RepoDigests` entry. `postgres:16` and `python:3.12-alpine` were pulled before the suite. The suite still built the fixture image, started compose from the pinned digest, and restored the previous `citation-researcher:1.0.0` tag (absent at the start, so the tag was removed). `citation-researcher-fixture:test` was removed. `MANIFOLD_MODEL_CMD` was not set.
