import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RuntimeExit } from "../src/exit.js";
import {
  collectSecrets,
  loadHookModule,
  assertHookTable,
  hookEvent,
  openHooksLog,
  appendHookLog,
  callHook,
  applyHookResult
} from "../src/hooks.js";

const hooksFixture = fileURLToPath(new URL("./fixtures/hooks", import.meta.url));

function linkedDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  fs.writeFileSync(path.join(dir, "package.json"), "{\"type\":\"module\"}\n");
  const dest = path.join(dir, "node_modules", "@manifold", "hooks");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.symlinkSync(hooksFixture, dest);
  return dir;
}

test("loadHookModule reads hooks and HOOK_EVENTS from cwd", async () => {
  const dir = linkedDir();
  try {
    const loaded = await loadHookModule(dir);
    assert.equal(loaded.HOOK_EVENTS.compact, "before_model");
    assert.equal(loaded.HOOK_EVENTS["redact-secrets"], "before_tool");
    assert.equal(loaded.HOOK_EVENTS["log-tool"], "after_tool");
    assert.equal(loaded.HOOK_EVENTS["check-output"], "before_return");
    assert.equal(typeof loaded.hooks.compact, "function");
    assert.equal(typeof loaded.hooks["check-output"], "function");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing hook package, a bad id, and a mismatched event exit 2", async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  fs.writeFileSync(path.join(empty, "package.json"), "{\"type\":\"module\"}\n");
  await assert.rejects(
    () => loadHookModule(empty),
    (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "hook package not resolvable"
  );
  fs.rmSync(empty, { recursive: true, force: true });

  const dir = linkedDir();
  try {
    const loaded = await loadHookModule(dir);
    assert.throws(
      () => assertHookTable({ hooks: [{ id: "nope", on: "before_model" }] }, loaded),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "unknown hook id nope"
    );
    assert.throws(
      () => assertHookTable({ hooks: [{ id: "compact", on: "before_tool" }] }, loaded),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "hook compact expects before_model"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("hookEvent has every key and secrets are an array", () => {
  assert.deepEqual(
    hookEvent(
      { name: "citation-researcher", version: "1.0.0" },
      1,
      { id: "compact", on: "before_model" },
      [{ name: "FILE_TOKEN", value: "file-token-value" }]
    ),
    {
      hook: { id: "compact", on: "before_model" },
      agent: { name: "citation-researcher", version: "1.0.0" },
      step: 1,
      messages: null,
      tool: null,
      output: null,
      outputSchema: null,
      secrets: [{ name: "FILE_TOKEN", value: "file-token-value" }]
    }
  );
});

test("callHook clones the event and applyHookResult applies the four fields", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  try {
    const event = hookEvent({ name: "demo", version: "1.0.0" }, 1, { id: "compact", on: "before_model" }, []);
    event.messages = [{ role: "system", content: "a", toolCallId: null, toolCalls: [] }];
    callHook((payload) => {
      payload.messages.push({ role: "user", content: "b", toolCallId: null, toolCalls: [] });
      return { ok: true, messages: null, tool: null, output: null, log: null, error: null };
    }, event);
    assert.equal(event.messages.length, 1);

    const kept = [{ role: "system", content: "keep" }];
    const state = { messages: kept, arguments: { query: "old" }, candidate: { answer: "x" } };
    assert.throws(
      () => applyHookResult("before_model", {
        ok: false,
        messages: [],
        tool: null,
        output: null,
        log: null,
        error: { code: "output_rejected", message: "stopped" }
      }, state, dir),
      (err) => err instanceof RuntimeExit && err.exitCode === 1 && err.message === "stopped"
    );
    assert.equal(state.messages[0].content, "keep");

    applyHookResult("before_model", {
      ok: true,
      messages: [{ role: "system", content: "short", toolCallId: null, toolCalls: [] }],
      tool: null,
      output: null,
      log: null,
      error: null
    }, state, dir);
    assert.deepEqual(state.messages, [{ role: "system", content: "short" }]);

    applyHookResult("before_tool", {
      ok: true,
      messages: null,
      tool: { name: "echo", callId: "c1_0", arguments: { query: "replaced" }, result: null, isError: false },
      output: null,
      log: null,
      error: null
    }, state, dir);
    assert.deepEqual(state.arguments, { query: "replaced" });

    openHooksLog(dir);
    fs.writeFileSync(path.join(dir, "hooks.log"), "junk\n");
    openHooksLog(dir);
    assert.equal(fs.readFileSync(path.join(dir, "hooks.log"), "utf8"), "");
    applyHookResult("after_tool", {
      ok: true,
      messages: null,
      tool: null,
      output: null,
      log: { event: "after_tool", hook: "log-tool", ok: true },
      error: null
    }, state, dir);
    assert.equal(fs.readFileSync(path.join(dir, "hooks.log"), "utf8"), "{\"event\":\"after_tool\",\"hook\":\"log-tool\",\"ok\":true}\n");

    applyHookResult("before_return", {
      ok: true,
      messages: null,
      tool: null,
      output: null,
      log: null,
      error: null
    }, state, dir);
    assert.deepEqual(state.candidate, { answer: "x" });
    applyHookResult("before_return", {
      ok: true,
      messages: null,
      tool: null,
      output: { answer: "from-hook", citations: ["h"] },
      log: null,
      error: null
    }, state, dir);
    assert.deepEqual(state.candidate, { answer: "from-hook", citations: ["h"] });
    appendHookLog(dir, { ok: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("collectSecrets keeps only set secret config and rejects required or bad boolean values", () => {
  const manifest = {
    config: [
      { name: "FILE_TOKEN", type: "secret", required: true, description: "token" },
      { name: "OPTIONAL_TOKEN", type: "secret", required: false, description: "optional" },
      { name: "WIKI_LANG", type: "text", required: false, description: "lang" },
      { name: "EXTRA", type: "boolean", required: false, description: "flag" }
    ]
  };
  assert.deepEqual(
    collectSecrets(manifest, { FILE_TOKEN: "file-token-value", WIKI_LANG: "en", EXTRA: "true" }),
    [{ name: "FILE_TOKEN", value: "file-token-value" }]
  );
  assert.throws(
    () => collectSecrets(manifest, {}),
    (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "missing config FILE_TOKEN"
  );
  assert.throws(
    () => collectSecrets(manifest, { FILE_TOKEN: "file-token-value", EXTRA: "yes" }),
    (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "invalid boolean config EXTRA"
  );
});
