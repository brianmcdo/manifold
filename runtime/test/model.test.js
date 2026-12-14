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
  process.env.MANIFOLD_MODEL_LOG = log;
  process.env.MANIFOLD_FAKE_STEPS = JSON.stringify([
    { message: { toolCalls: [{ name: "echo", arguments: { query: "q" } }] } }
  ]);
  try {
    const result = await callModel(scripted, request, dir);
    assert.equal(result.message.toolCalls[0].id, "c1_0");
    assert.deepEqual(result.message.toolCalls[0].arguments, { query: "q" });
    assert.equal(result.message.content, "");
    assert.deepEqual(JSON.parse(fs.readFileSync(log, "utf8")), request);
    process.env.MANIFOLD_FAKE_STEPS = "[]";
    const failed = await callModel(scripted, request, dir);
    assert.equal(typeof failed.error, "string");
  } finally {
    delete process.env.MANIFOLD_MODEL_LOG;
    delete process.env.MANIFOLD_FAKE_STEPS;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
