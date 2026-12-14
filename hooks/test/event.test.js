import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { HOOK_EVENTS, LIMITS, REDACTED } from "../src/constants.js";
import {
  deepCopy,
  expectHook,
  failResult,
  okResult,
  requireNull,
  requirePresent,
  validateCommon,
  validateMessages,
  validateTool
} from "../src/event.js";

const identity = {
  hook: { id: "compact", on: "before_model" },
  agent: { name: "citation-researcher", version: "1.0.0" },
  step: 1,
  secrets: []
};

test("package.json is the private ESM package with no dependencies and no bin", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.name, "@manifold/hooks");
  assert.equal(pkg.version, "1.0.0");
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, "module");
  assert.equal(pkg.license, "MIT");
  assert.equal(
    pkg.description,
    "Pure hooks for the Manifold harness: compact, redact-secrets, log-tool, check-output."
  );
  assert.deepEqual(pkg.engines, { node: ">=20" });
  assert.equal(pkg.main, "./src/index.js");
  assert.deepEqual(pkg.exports, {
    ".": "./src/index.js",
    "./compact": "./src/compact.js",
    "./redact-secrets": "./src/redact-secrets.js",
    "./log-tool": "./src/log-tool.js",
    "./check-output": "./src/check-output.js"
  });
  assert.deepEqual(pkg.files, ["src", "README.md"]);
  assert.deepEqual(pkg.scripts, { test: "node --test" });
  assert.equal("dependencies" in pkg, false);
  assert.equal("devDependencies" in pkg, false);
  assert.equal("bin" in pkg, false);
  assert.equal("types" in pkg, false);
});

test("constants are frozen at the contract values", () => {
  assert.equal(REDACTED, "[REDACTED]");
  assert.deepEqual(HOOK_EVENTS, {
    "compact": "before_model",
    "redact-secrets": "before_tool",
    "log-tool": "after_tool",
    "check-output": "before_return"
  });
  assert.deepEqual(LIMITS, {
    toolResultChars: 2000,
    toolArgumentsChars: 500,
    transcriptChars: 24000,
    logFieldChars: 2000,
    minSecretLength: 8
  });
  assert.equal(Object.isFrozen(HOOK_EVENTS), true);
  assert.equal(Object.isFrozen(LIMITS), true);
  assert.throws(() => {
    HOOK_EVENTS.compact = "after_model";
  });
  assert.equal(HOOK_EVENTS.compact, "before_model");
});

test("expectHook rejects a non-object and a mismatched id or event", () => {
  assert.deepEqual(expectHook(null, "compact", "before_model"), failResult("invalid_event", "event must be an object"));
  assert.equal(expectHook(identity, "compact", "before_model"), null);
  const wrong = expectHook(
    { hook: { id: "log-tool", on: "before_model" } },
    "compact",
    "before_model"
  );
  assert.equal(wrong.error.code, "hook_mismatch");
  assert.equal(wrong.error.message, "compact expects before_model");
  assert.equal(wrong.ok, false);
  assert.equal(wrong.messages, null);
  assert.equal(wrong.tool, null);
  assert.equal(wrong.output, null);
  assert.equal(wrong.log, null);
});

test("validateCommon reports the first bad identity field", () => {
  assert.equal(validateCommon(identity), null);
  assert.equal(validateCommon({ ...identity, agent: null, step: 0, secrets: null }), "agent must be an object");
  assert.equal(
    validateCommon({ ...identity, agent: { name: "", version: "1.0.0" } }),
    "agent.name must be a non-empty string"
  );
  assert.equal(
    validateCommon({ ...identity, agent: { name: "citation-researcher", version: "" } }),
    "agent.version must be a non-empty string"
  );
  assert.equal(validateCommon({ ...identity, step: 0, secrets: null }), "step must be an integer >= 1");
  assert.equal(validateCommon({ ...identity, step: 1.5 }), "step must be an integer >= 1");
  assert.equal(validateCommon({ ...identity, secrets: null }), "secrets must be an array");
  assert.equal(
    validateCommon({ ...identity, secrets: [{ name: "FILE_TOKEN", value: 1 }] }),
    "secrets.0.value must be a string"
  );
});

test("validateMessages names the first bad message field", () => {
  assert.equal(validateMessages(null), "messages must be an array");
  const ok = {
    role: "assistant",
    content: "hello",
    toolCallId: null,
    toolCalls: [{ id: "call_1", name: "search", arguments: { query: "manifold" } }]
  };
  assert.equal(validateMessages([ok]), null);
  assert.equal(
    validateMessages([{ role: "narrator", content: "", toolCallId: null, toolCalls: [] }]),
    "messages.0.role must be system, user, assistant, or tool"
  );
  assert.equal(
    validateMessages([{ role: "tool", content: "x", toolCallId: null, toolCalls: [] }]),
    "messages.0.toolCallId must be a non-empty string"
  );
  assert.equal(
    validateMessages([{ role: "user", content: "x", toolCallId: "call_1", toolCalls: [] }]),
    "messages.0.toolCallId must be null"
  );
  assert.equal(
    validateMessages([{ role: "user", content: "x", toolCallId: null, toolCalls: [{ id: "call_1" }] }]),
    "messages.0.toolCalls must be empty"
  );
  assert.equal(
    validateMessages([{
      role: "assistant",
      content: "",
      toolCallId: null,
      toolCalls: [{ id: "", name: "search", arguments: {} }]
    }]),
    "messages.0.toolCalls.0.id must be a non-empty string"
  );
});

test("validateTool distinguishes before_tool from after_tool", () => {
  const before = {
    name: "search",
    callId: "call_1",
    arguments: { query: "manifold" },
    result: null,
    isError: false
  };
  assert.equal(validateTool(before, "before_tool"), null);
  assert.equal(validateTool(null, "before_tool"), "tool must be an object");
  assert.equal(validateTool({ ...before, result: {} }, "before_tool"), "tool.result must be null");
  assert.equal(validateTool({ ...before, isError: true }, "before_tool"), "tool.isError must be false");
  assert.equal(validateTool({ ...before, result: null, isError: true }, "after_tool"), null);
  const after = { ...before };
  delete after.result;
  assert.equal(validateTool(after, "after_tool"), "tool.result must be present");
  assert.equal(validateTool({ ...before, isError: "yes", result: {} }, "after_tool"), "tool.isError must be a boolean");
});

test("null and present checks, copies, and result objects", () => {
  assert.equal(requireNull({ tool: null }, "tool"), null);
  assert.equal(requireNull({ tool: {} }, "tool"), "tool must be null");
  assert.equal(requirePresent({}, "output"), "output must be present");
  assert.equal(requirePresent({ output: undefined }, "output"), "output must be present");
  assert.equal(requirePresent({ output: null }, "output"), null);

  const original = { nested: { n: 1 } };
  const copy = deepCopy(original);
  copy.nested.n = 2;
  assert.deepEqual(original, { nested: { n: 1 } });

  const ok = okResult({ output: null, messages: [] });
  assert.deepEqual(Object.keys(ok), ["ok", "messages", "tool", "output", "log", "error"]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.messages, []);
  assert.equal(ok.output, null);
  assert.equal(ok.error, null);

  const failed = failResult("invalid_event", "messages must be an array");
  assert.deepEqual(Object.keys(failed), ["ok", "messages", "tool", "output", "log", "error"]);
  assert.deepEqual(Object.keys(failed.error), ["code", "message"]);
  assert.equal(failed.ok, false);
  assert.equal(failed.messages, null);
  assert.deepEqual(failed.error, { code: "invalid_event", message: "messages must be an array" });
});
