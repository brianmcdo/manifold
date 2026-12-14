import { readFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { HOOK_EVENTS as EVENTS, LIMITS as LIMIT_VALUES } from "../src/constants.js";
import { hooks, HOOK_EVENTS, LIMITS, REDACTED } from "../src/index.js";
import compactModule, { run as compactRun } from "../src/compact.js";
import redactModule, { run as redactRun } from "../src/redact-secrets.js";
import logModule, { run as logRun } from "../src/log-tool.js";
import checkModule, { run as checkRun } from "../src/check-output.js";

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function message(role, content) {
  return { role, content, toolCallId: null, toolCalls: [] };
}

test("package exports and README name the package, the ids, and the research note", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(pkg.exports), [
    ".",
    "./compact",
    "./redact-secrets",
    "./log-tool",
    "./check-output"
  ]);
  assert.equal(pkg.name, "@manifold/hooks");
  assert.equal(pkg.version, "1.0.0");
  assert.equal(pkg.private, true);
  assert.equal("dependencies" in pkg, false);
  assert.equal("bin" in pkg, false);
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.equal(readme.includes("@manifold/hooks@1.0.0"), true);
  assert.equal(readme.includes("docs/research/hooks.md"), true);
  assert.equal(readme.includes("Still open"), false);
  for (const id of ["compact", "redact-secrets", "log-tool", "check-output"]) {
    assert.equal(readme.includes(id), true);
  }
});

test("the root map matches the specimen pins and the id modules", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../spec/example/manifest.full.json", import.meta.url), "utf8")
  );
  assert.deepEqual(Object.keys(hooks), ["compact", "redact-secrets", "log-tool", "check-output"]);
  assert.deepEqual(
    manifest.hooks.map((entry) => [entry.id, entry.on, entry.package.name, entry.package.version]),
    [
      ["compact", "before_model", "@manifold/hooks", "1.0.0"],
      ["redact-secrets", "before_tool", "@manifold/hooks", "1.0.0"],
      ["log-tool", "after_tool", "@manifold/hooks", "1.0.0"],
      ["check-output", "before_return", "@manifold/hooks", "1.0.0"]
    ]
  );
  assert.deepEqual(Object.entries(HOOK_EVENTS), manifest.hooks.map((entry) => [entry.id, entry.on]));
  assert.equal(hooks.compact, compactRun);
  assert.equal(compactModule, compactRun);
  assert.equal(hooks["redact-secrets"], redactRun);
  assert.equal(redactModule, redactRun);
  assert.equal(hooks["log-tool"], logRun);
  assert.equal(logModule, logRun);
  assert.equal(hooks["check-output"], checkRun);
  assert.equal(checkModule, checkRun);
  assert.equal(HOOK_EVENTS, EVENTS);
  assert.equal(LIMITS, LIMIT_VALUES);
  assert.equal(REDACTED, "[REDACTED]");
  assert.equal(Object.isFrozen(hooks), true);
  assert.equal(Object.isFrozen(HOOK_EVENTS), true);
  assert.equal(Object.isFrozen(LIMITS), true);
});

test("the root module has no default export and no camelCase aliases", async () => {
  const ns = await import("../src/index.js");
  assert.equal(ns.default, undefined);
  assert.deepEqual(Object.keys(ns).sort(), ["HOOK_EVENTS", "LIMITS", "REDACTED", "hooks"]);
  for (const name of ["compact", "redactSecrets", "logTool", "checkOutput", "run"]) {
    assert.equal(ns[name], undefined);
  }
});

test("source files do not import network or filesystem modules", () => {
  const banned = ["node:fs", "node:http", "node:https", "node:net", "node:dns"];
  const dir = new URL("../src/", import.meta.url);
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".js")) continue;
    const source = readFileSync(new URL(name, dir), "utf8");
    for (const mod of banned) assert.equal(source.includes(mod), false, `${name} ${mod}`);
  }
});

test("each hook leaves a frozen input unchanged and repeats its result", () => {
  const compactEvent = freeze({
    hook: { id: "compact", on: "before_model" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 1,
    messages: [message("system", "sys"), message("user", "question")],
    tool: null,
    output: null,
    outputSchema: null,
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  });
  const redactEvent = freeze({
    hook: { id: "redact-secrets", on: "before_tool" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 1,
    messages: null,
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "docs for AKIAIOSFODNN7EXAMPLE", token: "file-token-value" },
      result: null,
      isError: false
    },
    output: null,
    outputSchema: null,
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
  });
  const logEvent = freeze({
    hook: { id: "log-tool", on: "after_tool" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 1,
    messages: null,
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "manifold" },
      result: { titles: ["Manifold"] },
      isError: false
    },
    output: null,
    outputSchema: null,
    secrets: []
  });
  const checkEvent = freeze({
    hook: { id: "check-output", on: "before_return" },
    agent: { name: "citation-researcher", version: "1.0.0" },
    step: 1,
    messages: null,
    tool: null,
    output: { answer: "Yes.", citations: ["https://en.wikipedia.org/wiki/Manifold"] },
    outputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["answer", "citations"],
      properties: {
        answer: { type: "string", minLength: 1 },
        citations: { type: "array", items: { type: "string", minLength: 1 } }
      }
    },
    secrets: []
  });
  for (const [id, event] of [
    ["compact", compactEvent],
    ["redact-secrets", redactEvent],
    ["log-tool", logEvent],
    ["check-output", checkEvent]
  ]) {
    const snapshot = JSON.stringify(event);
    const first = hooks[id](event);
    const second = hooks[id](event);
    assert.equal(JSON.stringify(event), snapshot, id);
    assert.deepEqual(second, first, id);
    assert.equal(first.ok, true, id);
    assert.equal(typeof first.then, "undefined", id);
  }
});
