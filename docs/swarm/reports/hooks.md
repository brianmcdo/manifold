# Hooks package report

status: DONE

## Commands

Working directory: repository root.

| Command | Result |
| --- | --- |
| `node --test hooks/test/event.test.js` | FAIL (expected). 1 test file failed to load: `ERR_MODULE_NOT_FOUND` for `hooks/src/constants.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test hooks/test/event.test.js` | PASS. tests 7, pass 7, fail 0, exit 0. |
| `node --test hooks/test/compact.test.js` | FAIL (expected). `ERR_MODULE_NOT_FOUND` for `hooks/src/compact.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test hooks/test/compact.test.js` | PASS. tests 10, pass 10, fail 0, exit 0. |
| `node --test hooks/test/redact-secrets.test.js` | FAIL (expected). `ERR_MODULE_NOT_FOUND` for `hooks/src/redact-secrets.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test hooks/test/redact-secrets.test.js` | PASS. tests 7, pass 7, fail 0, exit 0. |
| `node --test hooks/test/log-tool.test.js` | FAIL (expected). `ERR_MODULE_NOT_FOUND` for `hooks/src/log-tool.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test hooks/test/log-tool.test.js` | PASS. tests 7, pass 7, fail 0, exit 0. |
| `node --test hooks/test/check-output.test.js` | FAIL (expected). `ERR_MODULE_NOT_FOUND` for `hooks/src/check-output.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test hooks/test/check-output.test.js` | PASS. tests 7, pass 7, fail 0, exit 0. |
| `node --test hooks/test/index.test.js` | FAIL (expected). `ERR_MODULE_NOT_FOUND` for `hooks/src/index.js`. tests 1, pass 0, fail 1, exit 1. |
| `node --test hooks/test/index.test.js` | PASS. tests 5, pass 5, fail 0, exit 0. |
| `node --test hooks/test/*.test.js` | PASS. tests 43, pass 43, fail 0, exit 0. |

The first failure of each task is the plan's red step, before that task's implementation existed. Each task's tests passed before the next task started. The final suite is 43 pass, 0 fail.

## Files created

- `hooks/package.json`
- `hooks/src/constants.js`
- `hooks/src/event.js`
- `hooks/src/compact.js`
- `hooks/src/redact.js`
- `hooks/src/redact-secrets.js`
- `hooks/src/log-tool.js`
- `hooks/src/schema.js`
- `hooks/src/check-output.js`
- `hooks/src/index.js`
- `hooks/test/event.test.js`
- `hooks/test/compact.test.js`
- `hooks/test/redact-secrets.test.js`
- `hooks/test/log-tool.test.js`
- `hooks/test/check-output.test.js`
- `hooks/test/index.test.js`

## Files modified

- `hooks/README.md` (replaced with the plan's package readme)

## Deviation

None. Test and implementation source match the plan. `package.json` has no dependencies, no `bin`, and no `./hook` export. `engines.node` is `>=20`, which is the value in `docs/research/hooks.md` and the plan's test. The shared stack line `Node >=22` does not override that package field: `docs/swarm/01-contract.md` says the research note is the hooks package contract, including `package.json`.
