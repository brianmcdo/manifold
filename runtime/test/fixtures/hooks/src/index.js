import fs from "node:fs";

export const HOOK_EVENTS = Object.freeze({
  compact: "before_model",
  "redact-secrets": "before_tool",
  "log-tool": "after_tool",
  "check-output": "before_return"
});

function result(partial) {
  return {
    ok: true,
    messages: null,
    tool: null,
    output: null,
    log: null,
    error: null,
    ...partial
  };
}

function record(event) {
  if (process.env.HOOK_LOG) {
    fs.appendFileSync(process.env.HOOK_LOG, `${JSON.stringify(event)}\n`);
  }
}

function scripted() {
  if (!process.env.HOOK_SCRIPT) return null;
  const list = JSON.parse(process.env.HOOK_SCRIPT);
  const n = globalThis.__manifoldHookCalls ?? 0;
  globalThis.__manifoldHookCalls = n + 1;
  const item = list[n];
  if (item === undefined || item === null) return null;
  return item;
}

function dispatch(event, passthrough) {
  record(event);
  const scriptedResult = scripted();
  if (scriptedResult) return scriptedResult;
  return passthrough();
}

export const hooks = Object.freeze({
  compact(event) {
    return dispatch(event, () => result({ messages: event.messages }));
  },
  "redact-secrets"(event) {
    return dispatch(event, () => result({ tool: event.tool }));
  },
  "log-tool"(event) {
    return dispatch(event, () => result({
      log: {
        event: "after_tool",
        hook: "log-tool",
        agent: event.agent.name,
        step: event.step,
        tool: event.tool.name,
        callId: event.tool.callId,
        ok: event.tool.isError === false,
        arguments: event.tool.arguments,
        result: event.tool.result
      }
    }));
  },
  "check-output"(event) {
    return dispatch(event, () => result({ output: event.output }));
  }
});
