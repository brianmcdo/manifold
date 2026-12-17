import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildModelRequest, normalizeAssistant, callModel } from "../src/model.js";

const scripted = fileURLToPath(new URL("./fixtures/scripted-model.js", import.meta.url));

test("buildModelRequest sends manifest model fields and progress parameters", () => {
  const request = buildModelRequest({
    model: { id: "gpt-4o-mini", reasoning: 0 },
    policy: { toolChoice: "auto", maxSteps: 8 },
    tools: {
      citations: {
        description: "Search.",
        progress: "query",
        stop: true,
        usage: "./tools/citations/README.md"
      },
      plain: { description: "Plain." }
    }
  }, 1, [{ role: "user", content: "{}" }]);
  assert.deepEqual(request.model, {
    id: "gpt-4o-mini",
    fallback: [],
    images: false,
    providerTools: [],
    reasoning: 0
  });
  assert.deepEqual(request.policy, { toolChoice: "auto", parallelToolCalls: false, maxSteps: 8 });
  assert.equal(request.step, 1);
  assert.equal(request.tools[0].name, "citations");
  assert.equal(request.tools[0].stop, undefined);
  assert.equal(request.tools[0].usage, undefined);
  assert.deepEqual(request.tools[0].parameters, {
    type: "object",
    additionalProperties: true,
    properties: { query: { type: "string" } }
  });
  assert.equal(Object.hasOwn(request.tools[1].parameters, "properties"), false);
});

test("toolChoice none sends no tools, and omitted policy fields stay omitted", () => {
  const none = buildModelRequest({
    model: { id: "gpt-4o-mini" },
    policy: { toolChoice: "none" },
    tools: { echo: { description: "Echo.", usage: "./tools/echo/README.md" } }
  }, 1, []);
  assert.deepEqual(none.tools, []);
  const bare = buildModelRequest({ model: { id: "gpt-4o-mini" }, tools: {} }, 2, []);
  assert.equal(Object.hasOwn(bare.policy, "maxSteps"), false);
  assert.equal(Object.hasOwn(bare.model, "reasoning"), false);
  assert.equal(bare.policy.toolChoice, "auto");
  assert.equal(bare.policy.parallelToolCalls, false);
  assert.deepEqual(bare.tools, []);
  assert.equal(bare.step, 2);
});

test("normalizeAssistant fills ids and rejects a non-object arguments value", () => {
  const filled = normalizeAssistant(1, { toolCalls: [{ name: "echo" }, { name: "other", id: "" }] });
  assert.equal(filled.message.role, "assistant");
  assert.equal(filled.message.content, "");
  assert.equal(filled.message.toolCalls[0].id, "c1_0");
  assert.deepEqual(filled.message.toolCalls[0].arguments, {});
  assert.equal(filled.message.toolCalls[1].id, "c1_1");
  assert.equal(normalizeAssistant(1, { toolCalls: [{ name: "echo", arguments: "q" }] }).error, "tool call arguments must be an object");
  assert.equal(normalizeAssistant(1, { role: "user", content: "x" }).error, "model response role user");
  assert.equal(Object.hasOwn(normalizeAssistant(1, { content: "{\"a\":1}" }).message, "toolCalls"), false);
});

test("callModel writes one JSON request and reads one JSON response", async () => {
  fs.chmodSync(scripted, 0o755);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-model-"));
  const log = path.join(dir, "model.log");
  const request = buildModelRequest({
    model: { id: "gpt-4o-mini" },
    policy: { maxSteps: 2 },
    tools: { echo: { description: "Echo.", usage: "./tools/echo/README.md", progress: "query" } }
  }, 1, [{ role: "user", content: "{\"question\":\"q\"}" }]);
  fs.writeFileSync(path.join(dir, "fake-steps.json"), JSON.stringify([
    { message: { toolCalls: [{ name: "echo", arguments: { query: "q" } }] } }
  ]));
  try {
    const result = await callModel(scripted, request, dir);
    assert.equal(result.message.toolCalls[0].id, "c1_0");
    assert.deepEqual(result.message.toolCalls[0].arguments, { query: "q" });
    assert.equal(result.message.content, "");
    assert.deepEqual(JSON.parse(fs.readFileSync(log, "utf8")), request);
    fs.writeFileSync(path.join(dir, "fake-steps.json"), "[]");
    const failed = await callModel(scripted, request, dir);
    assert.equal(typeof failed.error, "string");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const SPAWN_ENV_KEYS = new Set([
  "PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
  "NODE_PATH", "USER", "LOGNAME", "SHELL"
]);

test("callModel passes only the allowlisted environment", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-model-"));
  const program = path.join(dir, "env-model.js");
  const seenPath = path.join(dir, "seen.json");
  fs.writeFileSync(program, [
    "#!/usr/bin/env node",
    "import fs from \"node:fs\";",
    `fs.writeFileSync(${JSON.stringify(seenPath)}, JSON.stringify({ keys: Object.keys(process.env), tz: process.env.TZ ?? null }));`,
    "process.stdout.write(JSON.stringify({ message: { content: \"{}\" } }) + \"\\n\");",
    ""
  ].join("\n"));
  fs.chmodSync(program, 0o755);
  const saved = {
    SECRET_TOKEN: process.env.SECRET_TOKEN,
    MANIFOLD_MODEL_CMD: process.env.MANIFOLD_MODEL_CMD,
    TZ: process.env.TZ
  };
  process.env.SECRET_TOKEN = "super-secret";
  process.env.MANIFOLD_MODEL_CMD = "/tmp/should-not-pass";
  process.env.TZ = "UTC";
  try {
    const result = await callModel(program, { step: 1, messages: [] }, dir);
    assert.equal(result.error, undefined);
    const seen = JSON.parse(fs.readFileSync(seenPath, "utf8"));
    assert.equal(seen.keys.includes("SECRET_TOKEN"), false);
    assert.equal(seen.keys.includes("MANIFOLD_MODEL_CMD"), false);
    assert.equal(seen.keys.includes("PATH"), true);
    assert.equal(seen.tz, "UTC");
    for (const key of seen.keys) {
      // Node on macOS adds this after startup. The harness does not pass it.
      if (key === "__CF_USER_TEXT_ENCODING") continue;
      assert.equal(SPAWN_ENV_KEYS.has(key), true, key);
    }
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("callModel resolves when the model exits without reading a large stdin", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-model-"));
  try {
    const result = await callModel("/usr/bin/true", {
      step: 1,
      messages: [{ role: "user", content: "x".repeat(4 * 1024 * 1024) }]
    }, dir);
    assert.equal(typeof result, "object");
    assert.equal(typeof result.error, "string");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("callModel rejects model stdout above 8 MiB", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-model-"));
  const program = path.join(dir, "big-model.js");
  fs.writeFileSync(program, [
    "#!/usr/bin/env node",
    "process.stdout.write(\"y\".repeat(8 * 1024 * 1024 + 64));",
    ""
  ].join("\n"));
  fs.chmodSync(program, 0o755);
  try {
    const result = await callModel(program, { step: 1, messages: [{ role: "user", content: "q" }] }, dir);
    assert.equal(result.error, "model output too large");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
