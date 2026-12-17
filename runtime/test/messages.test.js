import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { RuntimeExit } from "../src/exit.js";
import { buildOpeningMessages, toHookMessages, fromHookMessages } from "../src/messages.js";
import { readInput } from "../src/input.js";
import { compileManifestSchema } from "../src/schema.js";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "manifold-messages-"));
}

test("opening messages are goals, prompt, then compact input", () => {
  const messages = buildOpeningMessages({
    goals: ["First goal.", "Second goal."],
    prompt: "Research the question."
  }, { question: "What is a manifold?" }, tempDir());
  assert.deepEqual(messages, [
    { role: "system", content: "First goal.\nSecond goal." },
    { role: "system", content: "Research the question." },
    { role: "user", content: "{\"question\":\"What is a manifold?\"}" }
  ]);
});

test("omitted goals and omitted input leave only the inline prompt", () => {
  const messages = buildOpeningMessages({ prompt: "Only prompt." }, undefined, tempDir());
  assert.deepEqual(messages, [{ role: "system", content: "Only prompt." }]);
});

test("a prompt path is the file bytes, including the trailing newline", () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "prompt.txt"), "from file\n");
  const messages = buildOpeningMessages({ prompt: "./prompt.txt" }, undefined, dir);
  assert.deepEqual(messages, [{ role: "system", content: "from file\n" }]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a missing prompt file exits 2", () => {
  assert.throws(
    () => buildOpeningMessages({ prompt: "./missing.txt" }, undefined, tempDir()),
    (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "missing prompt file"
  );
});

test("a prompt path that leaves the manifest directory exits 2 without reading", () => {
  const parent = tempDir();
  const dir = path.join(parent, "agent");
  const outside = path.join(parent, "secret.txt");
  fs.mkdirSync(dir);
  fs.writeFileSync(outside, "SECRET-BYTES\n");
  try {
    assert.throws(
      () => buildOpeningMessages({ prompt: "../secret.txt" }, undefined, dir),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "prompt path escapes manifest directory"
    );
    assert.throws(
      () => buildOpeningMessages({ prompt: "../missing-secret.txt" }, undefined, dir),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "prompt path escapes manifest directory"
    );
    fs.symlinkSync(outside, path.join(dir, "prompt.txt"));
    assert.throws(
      () => buildOpeningMessages({ prompt: "./prompt.txt" }, undefined, dir),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "prompt path escapes manifest directory"
    );
    fs.chmodSync(outside, 0o000);
    assert.throws(
      () => buildOpeningMessages({ prompt: "./prompt.txt" }, undefined, dir),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "prompt path escapes manifest directory"
    );
  } finally {
    try { fs.chmodSync(outside, 0o644); } catch { /* already removed */ }
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test("a prompt symlink that stays inside the manifest directory is read", () => {
  const dir = tempDir();
  try {
    const nested = path.join(dir, "notes");
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(dir, "real.txt"), "from file\n");
    fs.symlinkSync(path.join(dir, "real.txt"), path.join(nested, "prompt.txt"));
    const messages = buildOpeningMessages({ prompt: "./notes/prompt.txt" }, undefined, dir);
    assert.deepEqual(messages, [{ role: "system", content: "from file\n" }]);
    const viaDotDot = buildOpeningMessages({ prompt: "./notes/../real.txt" }, undefined, dir);
    assert.deepEqual(viaDotDot, [{ role: "system", content: "from file\n" }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("input JSON keeps source key order", () => {
  const messages = buildOpeningMessages({ prompt: "P" }, { b: 1, a: 2 }, tempDir());
  assert.equal(messages[1].content, "{\"b\":1,\"a\":2}");
});

test("hook messages round-trip and recover tool names", () => {
  const internal = [
    { role: "system", content: "sys" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1_0", name: "echo", arguments: { query: "q" } }]
    },
    { role: "tool", name: "echo", toolCallId: "c1_0", content: "{\"ok\":true}" }
  ];
  const hook = toHookMessages(internal);
  assert.equal(hook[0].toolCallId, null);
  assert.deepEqual(hook[0].toolCalls, []);
  assert.equal(hook[2].name, "echo");
  assert.equal(hook[2].toolCallId, "c1_0");
  assert.deepEqual(hook[1].toolCalls, [{ id: "c1_0", name: "echo", arguments: { query: "q" } }]);
  assert.deepEqual(fromHookMessages(hook), internal);
});

test("a tool result keeps its name when the assistant call is gone", () => {
  const internal = [
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1_0", name: "echo", arguments: { query: "q" } }]
    },
    { role: "tool", name: "echo", toolCallId: "c1_0", content: "{\"ok\":true}" }
  ];
  const orphan = toHookMessages(internal).filter((message) => message.role === "tool");
  assert.equal(orphan[0].name, "echo");
  assert.deepEqual(fromHookMessages(orphan), [
    { role: "tool", name: "echo", toolCallId: "c1_0", content: "{\"ok\":true}" }
  ]);
});

test("a tool result with no name and no assistant call is rejected", () => {
  assert.throws(
    () => fromHookMessages([{ role: "tool", content: "x", toolCallId: "c1_0", toolCalls: [] }]),
    (err) => err instanceof RuntimeExit && err.exitCode === 1 && err.message === "bad message replacement"
  );
  assert.throws(
    () => fromHookMessages([{ role: "tool", name: "", content: "x", toolCallId: "c1_0", toolCalls: [] }]),
    (err) => err instanceof RuntimeExit && err.exitCode === 1 && err.message === "bad message replacement"
  );
  assert.throws(
    () => fromHookMessages([{ role: "narrator", content: "x", toolCallId: null, toolCalls: [] }]),
    (err) => err instanceof RuntimeExit && err.exitCode === 1 && err.message === "bad message replacement"
  );
});

test("readInput parses JSON, treats whitespace and a TTY as absent, and prefers a file", async () => {
  const parsed = await readInput(null, Readable.from(["{\"question\":\"x\"}"]));
  assert.deepEqual(parsed, { value: { question: "x" } });
  const absent = await readInput(null, Readable.from([" \n\t"]));
  assert.deepEqual(absent, { absent: true });
  const tty = await readInput(null, { isTTY: true });
  assert.deepEqual(tty, { absent: true });
  await assert.rejects(
    () => readInput(null, Readable.from(["{"])),
    (err) => err instanceof RuntimeExit && err.exitCode === 2
  );
  const dir = tempDir();
  const file = path.join(dir, "in.json");
  fs.writeFileSync(file, "{\"question\":\"file\"}\n");
  const fromFile = await readInput(file, Readable.from(["not json"]));
  assert.deepEqual(fromFile, { value: { question: "file" } });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("compileManifestSchema ignores a top-level $schema and stays offline", () => {
  const compiled = compileManifestSchema({
    $schema: "https://example.invalid/not-a-schema",
    type: "object",
    additionalProperties: false,
    required: ["question"],
    properties: { question: { type: "string", minLength: 1 } }
  });
  assert.equal(compiled.check({ question: "x" }).ok, true);
  const rejected = compiled.check({});
  assert.equal(rejected.ok, false);
  assert.match(rejected.message, /question/);
});

test("a schema that cannot compile exits 2", () => {
  assert.throws(
    () => compileManifestSchema({ type: "object", required: "question" }),
    (err) => err instanceof RuntimeExit && err.exitCode === 2
  );
});
