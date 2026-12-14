# Runtime report

status: DONE_WITH_CONCERNS

## Test summary

Final combined run: 50 pass, 0 fail.

| Task | Command | Result |
| --- | --- | --- |
| 1 | `node --test runtime/test/argv.test.js` | 4 pass, 0 fail |
| 2 | `node --test runtime/test/messages.test.js` | 8 pass, 1 fail, then 9 pass, 0 fail |
| 3 | `node --test runtime/test/model.test.js` | 4 pass, 0 fail |
| 4 | `node --test runtime/test/tools.test.js` | 3 pass, 0 fail |
| 5 | `node --test runtime/test/hooks.test.js` | 5 pass, 0 fail |
| 6 | `node --test runtime/test/loop.test.js` | 23 pass, 0 fail |
| 7 | `node --test runtime/test/golden.test.js` | 0 pass, 2 fail, then 2 pass, 0 fail |
| all | `node --test` on the seven files above | 50 pass, 0 fail |

## Commands run

From the repository root:

```text
chmod +x runtime/bin/manifold && npm install --prefix runtime && node --test runtime/test/argv.test.js
node --test runtime/test/messages.test.js
node --test runtime/test/messages.test.js
chmod +x runtime/test/fixtures/scripted-model.js runtime/test/fixtures/echo/run && node --test runtime/test/model.test.js && node --test runtime/test/tools.test.js
node --test runtime/test/hooks.test.js
node --test runtime/test/loop.test.js
chmod +x runtime/test/fixtures/fake-model.js runtime/test/fixtures/citations-run.js && node --test runtime/test/golden.test.js
node --check runtime/test/fixtures/fake-model.js && node --check runtime/test/fixtures/citations-run.js && node --test runtime/test/golden.test.js
node --test runtime/test/argv.test.js runtime/test/messages.test.js runtime/test/model.test.js runtime/test/tools.test.js runtime/test/hooks.test.js runtime/test/loop.test.js runtime/test/golden.test.js
```

`npm install --prefix runtime` used network and added Ajv 8. Tests do not open a network connection.

## Files created

- `runtime/package.json`
- `runtime/package-lock.json` (from `npm install`)
- `runtime/node_modules/` (from `npm install`)
- `runtime/bin/manifold`
- `runtime/src/exit.js`
- `runtime/src/argv.js`
- `runtime/src/main.js`
- `runtime/src/messages.js`
- `runtime/src/input.js`
- `runtime/src/schema.js`
- `runtime/src/model.js`
- `runtime/src/tools.js`
- `runtime/src/hooks.js`
- `runtime/src/loop.js`
- `runtime/test/argv.test.js`
- `runtime/test/messages.test.js`
- `runtime/test/model.test.js`
- `runtime/test/tools.test.js`
- `runtime/test/hooks.test.js`
- `runtime/test/loop.test.js`
- `runtime/test/golden.test.js`
- `runtime/test/fixtures/scripted-model.js`
- `runtime/test/fixtures/echo/run`
- `runtime/test/fixtures/echo/README.md`
- `runtime/test/fixtures/hooks/package.json`
- `runtime/test/fixtures/hooks/src/index.js`
- `runtime/test/fixtures/fake-model.js`
- `runtime/test/fixtures/citations-run.js`

`runtime/README.md` was already present and was not edited.

## Deviations

1. `runtime/src/input.js` does not pass stdin chunks straight to `Buffer.concat`. The plan's `readInput` throws `ERR_INVALID_ARG_TYPE` when a chunk is a string. `runtime/test/messages.test.js` feeds `Readable.from` string chunks, so each chunk is copied with `Buffer.from` when `typeof chunk === "string"`. Buffer chunks, which `process.stdin` yields, are unchanged. This is the only source change from the plan.

2. The first golden run failed because a markdown fence was copied onto the end of `runtime/test/fixtures/fake-model.js`. That fence was removed. The fixture now matches the plan's script.

No other plan step was changed. The loop follows the contract and the plan: Ajv accepts a candidate before any `before_return` hook, and `ok: false` exits 1 with empty stdout. Hooks are imported in process from `@manifold/hooks` resolved in the working directory. Tests use `runtime/test/fixtures/hooks`, not the `hooks/` package.
