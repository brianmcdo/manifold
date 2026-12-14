import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { RuntimeExit } from "./exit.js";
import { fromHookMessages } from "./messages.js";

const CONFIG_NAME = /^[A-Z][A-Z0-9_]*$/;

export function collectSecrets(manifest, env) {
  const secrets = [];
  const items = manifest.config ?? [];
  if (!Array.isArray(items)) throw new RuntimeExit(2, "invalid config");
  for (const item of items) {
    if (!item || typeof item.name !== "string" || !CONFIG_NAME.test(item.name)) {
      throw new RuntimeExit(2, "invalid config name");
    }
    const raw = env[item.name];
    const missing = raw === undefined || raw === "";
    if (missing && item.required === true) {
      throw new RuntimeExit(2, `missing config ${item.name}`);
    }
    if (item.type === "boolean" && !missing && raw !== "true" && raw !== "false") {
      throw new RuntimeExit(2, `invalid boolean config ${item.name}`);
    }
    if (item.type === "secret" && !missing) {
      secrets.push({ name: item.name, value: String(raw) });
    }
  }
  return secrets;
}

export async function loadHookModule(cwd) {
  const require = createRequire(pathToFileURL(path.join(cwd, "package.json")));
  let resolved;
  try {
    resolved = require.resolve("@manifold/hooks");
  } catch {
    throw new RuntimeExit(2, "hook package not resolvable");
  }
  let mod;
  try {
    mod = await import(pathToFileURL(resolved).href);
  } catch (err) {
    throw new RuntimeExit(2, `hook package not resolvable: ${err.message}`);
  }
  if (!mod.hooks || !mod.HOOK_EVENTS) {
    throw new RuntimeExit(2, "hook package missing hooks export");
  }
  return { hooks: mod.hooks, HOOK_EVENTS: mod.HOOK_EVENTS };
}

export function assertHookTable(manifest, hookModule) {
  const { hooks, HOOK_EVENTS } = hookModule;
  for (const entry of manifest.hooks ?? []) {
    const fn = hooks[entry.id];
    if (typeof fn !== "function") {
      throw new RuntimeExit(2, `unknown hook id ${entry.id}`);
    }
    if (HOOK_EVENTS[entry.id] !== entry.on) {
      throw new RuntimeExit(2, `hook ${entry.id} expects ${HOOK_EVENTS[entry.id]}`);
    }
  }
}

export function hookEvent(manifest, step, entry, secrets) {
  return {
    hook: { id: entry.id, on: entry.on },
    agent: { name: manifest.name, version: manifest.version },
    step,
    messages: null,
    tool: null,
    output: null,
    outputSchema: null,
    secrets
  };
}

export function openHooksLog(cwd) {
  fs.writeFileSync(path.join(cwd, "hooks.log"), "");
}

export function appendHookLog(cwd, log) {
  fs.appendFileSync(path.join(cwd, "hooks.log"), `${JSON.stringify(log)}\n`, "utf8");
}

export function callHook(fn, event) {
  const payload = JSON.parse(JSON.stringify(event));
  let result;
  try {
    result = fn(payload);
  } catch (err) {
    return {
      ok: false,
      messages: null,
      tool: null,
      output: null,
      log: null,
      error: { code: "hook_threw", message: err instanceof Error ? err.message : String(err) }
    };
  }
  if (!result || typeof result !== "object" || Array.isArray(result) || typeof result.ok !== "boolean") {
    return {
      ok: false,
      messages: null,
      tool: null,
      output: null,
      log: null,
      error: { code: "invalid_result", message: "hook result is not an object" }
    };
  }
  return result;
}

export function applyHookResult(phase, result, state, cwd) {
  if (!result || result.ok !== true) {
    const message = result && result.error && typeof result.error.message === "string"
      ? result.error.message
      : "hook failed";
    throw new RuntimeExit(1, message);
  }
  if (phase === "before_model") {
    if (result.messages === null) return;
    state.messages = fromHookMessages(result.messages);
    return;
  }
  if (phase === "before_tool") {
    if (result.tool === null) return;
    if (typeof result.tool !== "object" || Array.isArray(result.tool)) {
      throw new RuntimeExit(1, "tool must be an object");
    }
    state.arguments = result.tool.arguments === undefined ? {} : result.tool.arguments;
    return;
  }
  if (phase === "after_tool") {
    if (result.log === null) return;
    if (typeof result.log !== "object" || Array.isArray(result.log)) {
      throw new RuntimeExit(1, "log must be an object");
    }
    appendHookLog(cwd, result.log);
    return;
  }
  if (phase === "before_return" && result.output !== null) {
    state.candidate = result.output;
  }
}
