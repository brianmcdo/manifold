import fs from "node:fs";
import path from "node:path";
import { RuntimeExit } from "./exit.js";
import { buildOpeningMessages, toHookMessages } from "./messages.js";
import { readInput } from "./input.js";
import { compileManifestSchema } from "./schema.js";
import { buildModelRequest, callModel } from "./model.js";
import { executeCall } from "./tools.js";
import {
  loadHookModule,
  assertHookTable,
  collectSecrets,
  openHooksLog,
  hookEvent,
  callHook,
  applyHookResult
} from "./hooks.js";

function readManifest(ctx) {
  const manifestPath = path.resolve(ctx.cwd, ctx.manifestPath ?? "manifest.json");
  let text;
  try {
    text = fs.readFileSync(manifestPath, "utf8");
  } catch (err) {
    throw new RuntimeExit(2, `manifest unreadable: ${err.message}`);
  }
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (err) {
    throw new RuntimeExit(2, `manifest unreadable: ${err.message}`);
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new RuntimeExit(2, "manifest must be an object");
  }
  if (!manifest.model || typeof manifest.model.id !== "string" || manifest.model.id === "") {
    throw new RuntimeExit(2, "manifest model.id missing");
  }
  return { manifest, manifestDir: path.dirname(manifestPath) };
}

export async function runLoop(ctx) {
  const { manifest, manifestDir } = readManifest(ctx);
  const toolChoice = manifest.policy?.toolChoice ?? "auto";
  if (toolChoice !== "auto" && toolChoice !== "none" && toolChoice !== "required") {
    throw new RuntimeExit(2, "invalid toolChoice");
  }
  const secrets = collectSecrets(manifest, ctx.env);
  if (typeof manifest.prompt === "string" && (manifest.prompt.startsWith("./") || manifest.prompt.startsWith("../"))) {
    if (!fs.existsSync(path.resolve(manifestDir, manifest.prompt))) {
      throw new RuntimeExit(2, "missing prompt file");
    }
  }
  const input = await readInput(ctx.inputPath ? path.resolve(ctx.cwd, ctx.inputPath) : null, ctx.stdin);
  if (input.absent && manifest.input !== undefined) throw new RuntimeExit(2, "input required");
  if (!input.absent && manifest.input !== undefined) {
    const checked = compileManifestSchema(manifest.input).check(input.value);
    if (!checked.ok) throw new RuntimeExit(2, `input schema validation failed: ${checked.message}`);
  }
  let outputCheck = null;
  if (manifest.output !== undefined) outputCheck = compileManifestSchema(manifest.output);
  if (manifest.hooks !== undefined && !Array.isArray(manifest.hooks)) {
    throw new RuntimeExit(2, "invalid hooks");
  }
  let hookModule = null;
  if (Array.isArray(manifest.hooks) && manifest.hooks.length > 0) {
    hookModule = await loadHookModule(ctx.cwd);
    assertHookTable(manifest, hookModule);
    openHooksLog(ctx.cwd);
  }
  let messages = buildOpeningMessages(manifest, input.absent ? undefined : input.value, manifestDir);
  const maxSteps = manifest.policy && Object.prototype.hasOwnProperty.call(manifest.policy, "maxSteps")
    ? manifest.policy.maxSteps
    : null;
  let step = 0;

  function runHookGroup(phase, fill) {
    const state = { messages, arguments: fill.arguments, candidate: fill.candidate };
    for (const entry of manifest.hooks) {
      if (entry.on !== phase) continue;
      const event = hookEvent(manifest, step, entry, secrets);
      if (phase === "before_model") event.messages = toHookMessages(state.messages);
      if (phase === "before_tool" || phase === "after_tool") event.tool = fill.tool(state.arguments);
      if (phase === "before_return") {
        event.output = state.candidate;
        event.outputSchema = manifest.output === undefined ? null : manifest.output;
      }
      applyHookResult(phase, callHook(hookModule.hooks[entry.id], event), state, ctx.cwd);
    }
    return state;
  }

  function acceptCandidate(candidate, fromStop) {
    if (outputCheck) {
      const checked = outputCheck.check(candidate);
      if (!checked.ok) {
        const text = `output schema validation failed: ${checked.message}`;
        if (fromStop) throw new RuntimeExit(1, text);
        messages = messages.concat([{ role: "user", content: text }]);
        return null;
      }
    }
    if (hookModule) {
      candidate = runHookGroup("before_return", { arguments: null, candidate, tool() { return null; } }).candidate;
      if (outputCheck) {
        const again = outputCheck.check(candidate);
        if (!again.ok) {
          throw new RuntimeExit(1, `output schema validation failed: ${again.message}`);
        }
      }
    }
    return `${JSON.stringify(candidate)}\n`;
  }

  while (true) {
    if (maxSteps !== null && step >= maxSteps) throw new RuntimeExit(1, "maxSteps exhausted");
    step += 1;
    if (hookModule) messages = runHookGroup("before_model", { arguments: null, candidate: null, tool() { return null; } }).messages;
    const model = await callModel(ctx.modelCmd, buildModelRequest(manifest, step, messages), ctx.cwd);
    if (model.error) throw new RuntimeExit(1, model.error);
    messages = messages.concat([model.message]);
    const calls = model.message.toolCalls;
    if (calls && calls.length > 0) {
      if (toolChoice === "none") throw new RuntimeExit(1, "tool call not allowed");
      let didStop = false;
      let stopValue;
      for (const call of calls) {
        let args = call.arguments;
        if (hookModule) {
          args = runHookGroup("before_tool", {
            arguments: args,
            candidate: null,
            tool(current) {
              return { name: call.name, callId: call.id, arguments: current, result: null, isError: false };
            }
          }).arguments;
        }
        const executed = await executeCall(manifest, manifestDir, call.name, args);
        if (hookModule) {
          runHookGroup("after_tool", {
            arguments: args,
            candidate: null,
            tool() {
              return { name: call.name, callId: call.id, arguments: args, result: executed.value, isError: executed.isError };
            }
          });
        }
        const spec = manifest.tools ? manifest.tools[call.name] : undefined;
        if (spec && spec.stop === true) {
          if (executed.isError) throw new RuntimeExit(1, "stop tool failed");
          didStop = true;
          stopValue = executed.value;
          break;
        }
        messages = messages.concat([{
          role: "tool",
          name: call.name,
          toolCallId: call.id,
          content: JSON.stringify(executed.value)
        }]);
      }
      if (didStop) {
        ctx.stdout.write(acceptCandidate(stopValue, true));
        return 0;
      }
      continue;
    }
    if (toolChoice === "required") {
      messages = messages.concat([{ role: "user", content: "tool call required" }]);
      continue;
    }
    const content = model.message.content ?? "";
    if (content === "") {
      messages = messages.concat([{ role: "user", content: "output is not JSON: empty content" }]);
      continue;
    }
    let candidate;
    try {
      candidate = JSON.parse(content);
    } catch (err) {
      messages = messages.concat([{ role: "user", content: `output is not JSON: ${err.message}` }]);
      continue;
    }
    const written = acceptCandidate(candidate, false);
    if (written === null) continue;
    ctx.stdout.write(written);
    return 0;
  }
}
