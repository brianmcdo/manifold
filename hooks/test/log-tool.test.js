import { mkdtemp, readdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import run from "../src/log-tool.js";

function base(fields = {}) {
  return {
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
    secrets: [],
    ...fields
  };
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

test("returns the nine-key record in contract order", () => {
  const result = run(base());
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.messages, null);
  assert.equal(result.tool, null);
  assert.equal(result.output, null);
  assert.deepEqual(Object.keys(result), ["ok", "messages", "tool", "output", "log", "error"]);
  assert.deepEqual(Object.keys(result.log), [
    "event",
    "hook",
    "agent",
    "step",
    "tool",
    "callId",
    "ok",
    "arguments",
    "result"
  ]);
  assert.deepEqual(result.log, {
    event: "after_tool",
    hook: "log-tool",
    agent: "citation-researcher",
    step: 1,
    tool: "search",
    callId: "call_1",
    ok: true,
    arguments: { query: "manifold" },
    result: { titles: ["Manifold"] }
  });
  assert.equal(
    JSON.stringify(result.log),
    '{"event":"after_tool","hook":"log-tool","agent":"citation-researcher","step":1,"tool":"search","callId":"call_1","ok":true,"arguments":{"query":"manifold"},"result":{"titles":["Manifold"]}}'
  );
});

test("keeps the hook successful when the tool failed", () => {
  const result = run(base({
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "manifold" },
      result: { error: "nope" },
      isError: true
    }
  }));
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.log.ok, false);
  assert.deepEqual(result.log.result, { error: "nope" });
});

test("redacts secrets inside result and arguments", () => {
  const result = run(base({
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }],
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "docs for AKIAIOSFODNN7EXAMPLE" },
      result: { note: "xxfile-token-valueyy" },
      isError: false
    }
  }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.log.arguments, { query: "docs for [REDACTED]" });
  assert.deepEqual(result.log.result, { note: "xx[REDACTED]yy" });
});

test("redacts configured secrets and patterns in the tool name and call id", () => {
  const result = run(base({
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }],
    tool: {
      name: "search-file-token-value",
      callId: `sk-${"a".repeat(24)}`,
      arguments: { query: "manifold" },
      result: { titles: ["Manifold"] },
      isError: false
    }
  }));
  assert.equal(result.ok, true);
  assert.equal(result.log.tool, "search-[REDACTED]");
  assert.equal(result.log.callId, "[REDACTED]");
  assert.deepEqual(result.log.arguments, { query: "manifold" });
  assert.deepEqual(result.log.result, { titles: ["Manifold"] });
});

test("truncates a field only after redaction, and only when its JSON exceeds 2000", () => {
  assert.equal(JSON.stringify("a".repeat(1998)).length, 2000);
  assert.equal(JSON.stringify("a".repeat(1999)).length, 2001);

  const kept = run(base({
    tool: {
      ...base().tool,
      arguments: "a".repeat(1998),
      result: { titles: ["Manifold"] }
    }
  }));
  assert.equal(kept.log.arguments, "a".repeat(1998));
  assert.deepEqual(kept.log.result, { titles: ["Manifold"] });

  const truncatedArguments = run(base({
    tool: {
      ...base().tool,
      arguments: "a".repeat(1999),
      result: { titles: ["Manifold"] }
    }
  }));
  assert.equal(truncatedArguments.log.arguments, "[log truncated]");
  assert.equal(typeof truncatedArguments.log.arguments, "string");
  assert.deepEqual(truncatedArguments.log.result, { titles: ["Manifold"] });

  const truncatedResult = run(base({
    tool: {
      ...base().tool,
      arguments: { query: "manifold" },
      result: "a".repeat(1999)
    }
  }));
  assert.deepEqual(truncatedResult.log.arguments, { query: "manifold" });
  assert.equal(truncatedResult.log.result, "[log truncated]");

  const redactedFirst = run(base({
    secrets: [{ name: "S", value: "s".repeat(3000) }],
    tool: {
      ...base().tool,
      arguments: "s".repeat(3000),
      result: { titles: ["Manifold"] }
    }
  }));
  assert.equal(redactedFirst.log.arguments, "[REDACTED]");
});

test("does not create a file or import the filesystem", async () => {
  const dir = await mkdtemp(join(tmpdir(), "manifold-hooks-"));
  const previous = process.cwd();
  try {
    process.chdir(dir);
    const result = run(base());
    assert.equal(result.ok, true);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    process.chdir(previous);
  }
  for (const name of ["log-tool.js", "redact.js"]) {
    const source = readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
    assert.equal(source.includes("node:fs"), false, name);
    assert.equal(source.includes("hooks.log"), false, name);
  }
});

test("leaves a frozen input unchanged and repeats the same record", () => {
  const event = freeze(base({
    secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }],
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: "file-token-value" },
      result: { note: "file-token-value" },
      isError: false
    }
  }));
  const snapshot = JSON.stringify(event);
  const first = run(event);
  const second = run(event);
  assert.equal(JSON.stringify(event), snapshot);
  assert.deepEqual(second, first);
  assert.equal(first.log.arguments.query, "[REDACTED]");
});

test("rejects a mismatched hook and a bad tool without revealing the secret", () => {
  const secret = "file-token-value";
  const mismatched = run(base({
    hook: { id: "log-tool", on: "before_tool" },
    secrets: [{ name: "FILE_TOKEN", value: secret }]
  }));
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.error.code, "hook_mismatch");
  assert.equal(mismatched.error.message, "log-tool expects after_tool");
  assert.equal(mismatched.log, null);
  assert.equal(mismatched.error.message.includes(secret), false);

  const badTool = run(base({
    secrets: [{ name: "FILE_TOKEN", value: secret }],
    tool: {
      name: "search",
      callId: "call_1",
      arguments: { query: secret },
      result: {},
      isError: "yes"
    }
  }));
  assert.equal(badTool.error.code, "invalid_event");
  assert.equal(badTool.error.message, "tool.isError must be a boolean");
  assert.equal(badTool.log, null);
  assert.equal(badTool.error.message.includes(secret), false);
  assert.equal(badTool.error.message.includes("\n"), false);
  assert.doesNotThrow(() => run(null));
  assert.equal(run(null).error.code, "invalid_event");
});
