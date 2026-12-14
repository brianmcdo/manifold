# Bootloader report

status: DONE_WITH_CONCERNS

## Commands

Working directory: repository root.

| Command | Result |
| --- | --- |
| `node --test bootloader/test/cli.test.js` | FAIL (expected). 1 test file failed to load: `ERR_MODULE_NOT_FOUND` for `bootloader/lib/bootloader.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test bootloader/test/cli.test.js` | FAIL. `findRepo` returned `/tmp` because `/tmp/spec` was a symlink to this repo's `spec/`. tests 11, pass 10, fail 1, exit 1. Removed that symlink and reran. |
| `node --test bootloader/test/cli.test.js` | PASS. tests 11, pass 11, fail 0, exit 0. |
| `node --test bootloader/test/validate.test.js` | FAIL (expected). `bootloader/lib/bootloader.js` did not export `validateManifest`. tests 1, pass 0, fail 1, exit 1. |
| `npm install --prefix bootloader` | PASS. added 5 packages (`ajv@8.20.0`). exit 0. |
| `node --test bootloader/test/validate.test.js` | PASS. tests 10, pass 10, fail 0, exit 0. |
| `node --test bootloader/test/buildable.test.js` | FAIL (expected). `bootloader/lib/bootloader.js` did not export `assertBuildable`. tests 1, pass 0, fail 1, exit 1. |
| `node --test bootloader/test/buildable.test.js` | PASS. tests 14, pass 14, fail 0, exit 0. |
| `node --test bootloader/test/stage.test.js` | FAIL (expected). `bootloader/lib/bootloader.js` did not export `localDigest`. tests 1, pass 0, fail 1, exit 1. |
| `node --test bootloader/test/stage.test.js` | PASS. tests 12, pass 12, fail 0, exit 0. |
| `node --test bootloader/test/layout.test.js` | FAIL (expected). `ENOENT` for `Dockerfile`. tests 2, pass 0, fail 2, exit 1. |
| `node --test bootloader/test/layout.test.js` | PASS. tests 2, pass 2, fail 0, exit 0. |
| `node --test bootloader/test/engine.test.js` | FAIL (expected). `--engine auto` and `--engine docker` exited 2 with `engine selection is not available`. tests 7, pass 1, fail 6, exit 1. |
| `node --test bootloader/test/engine.test.js` | PASS. tests 7, pass 7, fail 0, exit 0. |
| `node --test bootloader/test/cli.test.js bootloader/test/validate.test.js bootloader/test/buildable.test.js bootloader/test/stage.test.js bootloader/test/layout.test.js bootloader/test/engine.test.js` | PASS. tests 56, pass 56, fail 0, exit 0. |

Each task's tests passed before the next task started. The final suite is 56 pass, 0 fail. No `docker build` or `podman build` ran against a daemon. Engine tests use a fake `docker` or `podman` on `PATH`, or `--engine dir` when a real `info` command succeeds.

## Files created

- `bootloader/package.json`
- `bootloader/package-lock.json` (from `npm install --prefix bootloader`)
- `bootloader/node_modules/` (from that install)
- `bootloader/bin/manifold-bootloader` (mode `0755`)
- `bootloader/lib/bootloader.js`
- `bootloader/test/cli.test.js`
- `bootloader/test/validate.test.js`
- `bootloader/test/buildable.test.js`
- `bootloader/test/stage.test.js`
- `bootloader/test/layout.test.js`
- `bootloader/test/engine.test.js`
- `bootloader/test/fixtures/runtime-ok/package.json`
- `bootloader/test/fixtures/runtime-ok/bin/manifold` (mode `0755`)
- `bootloader/test/fixtures/runtime-ok/src/keep.js`
- `bootloader/test/fixtures/runtime-ok/node_modules/left-pad/index.js`
- `bootloader/test/fixtures/runtime-ok/.git/HEAD`
- `bootloader/test/fixtures/hooks-ok/package.json`
- `bootloader/test/fixtures/hooks-ok/index.js`
- `bootloader/test/fixtures/hooks-ok/extra.js`
- `bootloader/test/fixtures/hooks-ok/node_modules/ignored.txt`
- `bootloader/test/fixtures/hooks-ok/.git/HEAD`
- `bootloader/test/fixtures/agent/manifest.json`
- `bootloader/test/fixtures/agent/README.md`
- `bootloader/test/fixtures/agent/notes.txt`
- `bootloader/test/fixtures/agent/test/skip.txt`
- `bootloader/test/fixtures/agent/fixtures/fake-model` (mode `0755`)
- `bootloader/test/fixtures/agent/fixtures/compact.md`
- `bootloader/test/fixtures/agent/tools/citations/README.md`
- `bootloader/test/fixtures/agent/tools/citations/run` (mode `0755`)
- `bootloader/test/fixtures/agent/tools/citations/note.txt`

`bootloader/README.md` was already present and was not edited.

## Deviation

- `bootloader/test/fixtures/hooks-ok/extra.js` is `export const extra = true` plus a newline, with no semicolon. The plan's fixture snippet includes a semicolon. The stage test asserts the bytes without one, so the fixture follows the test.
- Before the CLI tests could pass, `/tmp/spec` (a symlink to this repo's `spec/`) was removed. `findRepo` walks parents of `os.tmpdir()`, and that symlink made `/tmp` look like a repo root. The bootloader code is the plan's `findRepo`.

No other plan step disagreed with `docs/swarm/01-contract.md`. The suite uses `bootloader/test/fixtures` for the runtime, the hooks package, and the citations manifest. `citation-researcher/manifest.json` was not created.
