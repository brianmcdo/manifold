# Hooks

One package, `@manifold/hooks@1.0.0`. The runtime imports `{ hooks, HOOK_EVENTS }` and calls `hooks[id](event)`. The functions return a result object. They do not write files, read the environment, or use the network. The runtime applies the returned messages, tool arguments, log record, and output.

| id | event | what it returns |
| --- | --- | --- |
| `compact` | `before_model` | A shorter transcript. |
| `redact-secrets` | `before_tool` | The tool call with secrets replaced by `[REDACTED]`. |
| `log-tool` | `after_tool` | One log record. The runtime appends it to `hooks.log`. |
| `check-output` | `before_return` | A copy of the candidate, or a rejection. |

There is no CLI and no bin entry. The package has no dependencies. The event and result shapes are in `docs/research/hooks.md`.

```sh
npm test --prefix hooks
```
