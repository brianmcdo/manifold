import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runLoop } from "../src/loop.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = path.join(root, "bin", "manifold");
const scriptedModel = path.join(root, "test", "fixtures", "scripted-model.js");
const echoRun = path.join(root, "test", "fixtures", "echo", "run");
const hooksFixture = path.join(root, "test", "fixtures", "hooks");
const OK = JSON.stringify({ answer: "ok", citations: ["https://example.com/source"] });

fs.chmodSync(scriptedModel, 0o755);

function outputSchema() {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: ["answer", "citations"],
    properties: {
      answer: { type: "string", minLength: 1 },
      citations: { type: "array", items: { type: "string", minLength: 1 } }
    }
  };
}

function hookEntries() {
  const pkg = { ecosystem: "npm", name: "@manifold/hooks", version: "1.0.0" };
  return [
    { id: "compact", package: pkg, on: "before_model" },
    { id: "redact-secrets", package: pkg, on: "before_tool" },
    { id: "log-tool", package: pkg, on: "after_tool" },
    { id: "check-output", package: pkg, on: "before_return" }
  ];
}

function baseManifest(extra = {}) {
  return {
    name: "demo",
    version: "1.0.0",
    goals: ["First goal.", "Second goal."],
    prompt: "Use tools.",
    model: { id: "gpt-4o-mini" },
    input: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      required: ["question"],
      properties: { question: { type: "string", minLength: 1 } }
    },
    output: outputSchema(),
    policy: { maxSteps: 4, toolChoice: "auto" },
    ...extra
  };
}

function writeWork(manifest, { hooks = false, echo = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-runtime-"));
  fs.writeFileSync(path.join(dir, "package.json"), "{\"type\":\"module\"}\n");
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  if (hooks) {
    const dest = path.join(dir, "node_modules", "@manifold", "hooks");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.symlinkSync(hooksFixture, dest);
  }
  if (echo) {
    const toolDir = path.join(dir, "tools", "echo");
    fs.mkdirSync(toolDir, { recursive: true });
    fs.copyFileSync(echoRun, path.join(toolDir, "run"));
    fs.chmodSync(path.join(toolDir, "run"), 0o755);
    fs.writeFileSync(path.join(toolDir, "README.md"), "Echo the query.\n");
  }
  return dir;
}

function runCli(dir, args, { input = "", env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: process.env.HOME ?? "", ...env },
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(input);
  });
}

function cli(dir, input, env = {}, args = ["--manifest", "manifest.json", "--model-cmd", scriptedModel]) {
  const spawnEnv = { ...env };
  if (Object.prototype.hasOwnProperty.call(spawnEnv, "MANIFOLD_FAKE_STEPS")) {
    fs.writeFileSync(path.join(dir, "fake-steps.json"), spawnEnv.MANIFOLD_FAKE_STEPS);
    delete spawnEnv.MANIFOLD_FAKE_STEPS;
  }
  delete spawnEnv.MANIFOLD_MODEL_LOG;
  return runCli(dir, args, { input, env: spawnEnv });
}

function readLog(dir) {
  const file = path.join(dir, "model.log");
  return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

async function withDir(manifest, options, fn) {
  const dir = writeWork(manifest, options);
  try {
    await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function okStep(content = OK) {
  return { message: { content } };
}

test("runLoop is a function", () => {
  assert.equal(typeof runLoop, "function");
});

test("exit 0 writes goals, prompt, and input on the model request", async () => {
  await withDir(baseManifest(), {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"What is a manifold?\"}");
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${OK}\n`);
    assert.equal(result.stderr, "");
    const [request] = readLog(dir);
    assert.deepEqual(request.messages, [
      { role: "system", content: "First goal.\nSecond goal." },
      { role: "system", content: "Use tools." },
      { role: "user", content: "{\"question\":\"What is a manifold?\"}" }
    ]);
    assert.equal(request.model.id, "gpt-4o-mini");
    assert.deepEqual(request.model.fallback, []);
    assert.equal(request.model.images, false);
    assert.equal(request.policy.toolChoice, "auto");
    assert.equal(request.policy.parallelToolCalls, false);
    assert.equal(request.policy.maxSteps, 4);
    assert.equal(request.step, 1);
    assert.deepEqual(request.tools, []);
  });
});

test("stdout is the before_return output and secrets omit text config", async () => {
  const manifest = baseManifest({
    hooks: hookEntries(),
    config: [
      { name: "FILE_TOKEN", type: "secret", required: true, description: "token" },
      { name: "WIKI_LANG", type: "text", required: false, description: "lang" }
    ]
  });
  await withDir(manifest, { hooks: true }, async (dir) => {
    const hookOut = { answer: "from-hook", citations: ["h"] };
    const result = await cli(dir, "{\"question\":\"q\"}", {
      FILE_TOKEN: "file-token-value",
      WIKI_LANG: "en",
      HOOK_LOG: path.join(dir, "events.log"),
      HOOK_SCRIPT: JSON.stringify([
        null,
        { ok: true, messages: null, tool: null, output: hookOut, log: null, error: null }
      ])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${JSON.stringify(hookOut)}\n`);
    const events = fs.readFileSync(path.join(dir, "events.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(events[0].secrets, [{ name: "FILE_TOKEN", value: "file-token-value" }]);
    assert.equal(events[1].hook.on, "before_return");
    assert.equal(events[1].outputSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  });
});

test("before_model can replace the transcript sent to the model", async () => {
  await withDir(baseManifest({ hooks: hookEntries() }), { hooks: true }, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_SCRIPT: JSON.stringify([
        {
          ok: true,
          messages: [{ role: "system", content: "short", toolCallId: null, toolCalls: [] }],
          tool: null,
          output: null,
          log: null,
          error: null
        },
        null
      ])
    });
    assert.equal(result.status, 0);
    assert.deepEqual(readLog(dir)[0].messages, [{ role: "system", content: "short" }]);
  });
});

test("Ajv failure repairs and does not call before_return", async () => {
  await withDir(baseManifest({ hooks: hookEntries() }), { hooks: true }, async (dir) => {
    const good = JSON.stringify({ answer: "yes", citations: ["https://example.com"] });
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_LOG: path.join(dir, "events.log"),
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        okStep(JSON.stringify({ answer: "", citations: ["x"] })),
        okStep(good)
      ])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${good}\n`);
    const requests = readLog(dir);
    assert.match(requests[1].messages.at(-1).content, /^output schema validation failed: /);
    const events = fs.readFileSync(path.join(dir, "events.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(events.map((event) => event.hook.on), ["before_model", "before_model", "before_return"]);
    assert.equal(events.filter((event) => event.hook.on === "before_return" && event.step === 1).length, 0);
    assert.equal(fs.readFileSync(path.join(dir, "hooks.log"), "utf8"), "");
  });
});

test("empty assistant content asks for JSON", async () => {
  await withDir(baseManifest(), {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([okStep(""), okStep(OK)])
    });
    assert.equal(result.status, 0);
    const messages = readLog(dir)[1].messages;
    assert.deepEqual(messages.at(-2), { role: "assistant", content: "" });
    assert.deepEqual(messages.at(-1), { role: "user", content: "output is not JSON: empty content" });
  });
});

test("maxSteps stops after the allowed model calls", async () => {
  const manifest = baseManifest({ policy: { maxSteps: 1, toolChoice: "auto" } });
  await withDir(manifest, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([okStep("not-json")])
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(readLog(dir).length, 1);
  });
});

test("a local tool result is sent back to the model and log-tool appends hooks.log", async () => {
  const manifest = baseManifest({
    hooks: hookEntries(),
    tools: { echo: { description: "Echo.", usage: "./tools/echo/README.md", progress: "query" } }
  });
  await withDir(manifest, { hooks: true, echo: true }, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "echo", arguments: { query: "hi" } }] } },
        okStep(OK)
      ])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${OK}\n`);
    const requests = readLog(dir);
    assert.equal(requests[0].tools[0].parameters.properties.query.type, "string");
    assert.equal(requests[1].messages.at(-1).content, "{\"ok\":true,\"query\":\"hi\"}");
    assert.equal(fs.readFileSync(path.join(dir, "hooks.log"), "utf8"), `${JSON.stringify({
      event: "after_tool",
      hook: "log-tool",
      agent: "demo",
      step: 1,
      tool: "echo",
      callId: "c1_0",
      ok: true,
      arguments: { query: "hi" },
      result: { ok: true, query: "hi" }
    })}\n`);
  });
});

test("before_tool arguments are what run reads", async () => {
  const manifest = baseManifest({
    hooks: hookEntries(),
    tools: { echo: { description: "Echo.", usage: "./tools/echo/README.md", progress: "query" } }
  });
  await withDir(manifest, { hooks: true, echo: true }, async (dir) => {
    const echoLog = path.join(dir, "tools", "echo", "echo.log");
    await cli(dir, "{\"question\":\"q\"}", {
      HOOK_SCRIPT: JSON.stringify([
        null,
        {
          ok: true,
          messages: null,
          tool: { name: "echo", callId: "c1_0", arguments: { query: "replaced" }, result: null, isError: false },
          output: null,
          log: null,
          error: null
        },
        null,
        null,
        null
      ]),
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "echo", arguments: { query: "hi" } }] } },
        okStep(OK)
      ])
    });
    const logged = JSON.parse(fs.readFileSync(echoLog, "utf8"));
    assert.deepEqual(logged.stdin, { query: "replaced" });
    assert.deepEqual(logged.argv, []);
    assert.equal(fs.realpathSync(logged.cwd), fs.realpathSync(path.join(dir, "tools", "echo")));
  });
});

test("before_tool ok false does not spawn the tool", async () => {
  const manifest = baseManifest({
    hooks: hookEntries(),
    tools: { echo: { description: "Echo.", usage: "./tools/echo/README.md" } }
  });
  await withDir(manifest, { hooks: true, echo: true }, async (dir) => {
    const echoLog = path.join(dir, "tools", "echo", "echo.log");
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_LOG: path.join(dir, "events.log"),
      HOOK_SCRIPT: JSON.stringify([
        null,
        { ok: false, messages: null, tool: null, output: null, log: null, error: { code: "output_rejected", message: "blocked" } }
      ]),
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "echo", arguments: { query: "hi" } }] } }
      ])
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /blocked/);
    assert.equal(fs.existsSync(echoLog), false);
    const events = fs.readFileSync(path.join(dir, "events.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(events.map((event) => event.hook.on), ["before_model", "before_tool"]);
  });
});

test("toolChoice none sends an empty tool list and exits 1 on a tool call", async () => {
  const manifest = baseManifest({ policy: { maxSteps: 2, toolChoice: "none" } });
  await withDir(manifest, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "echo", arguments: {} }] } }
      ])
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.deepEqual(readLog(dir)[0].tools, []);
    assert.equal(readLog(dir).length, 1);
  });
});

test("toolChoice required appends tool call required", async () => {
  const manifest = baseManifest({ policy: { maxSteps: 2, toolChoice: "required" } });
  await withDir(manifest, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([okStep(OK), okStep(OK)])
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(readLog(dir)[1].messages.at(-1).content, "tool call required");
    assert.equal(readLog(dir).length, 2);
  });
});

test("a stop tool's stdout is the result after one model call", async () => {
  const manifest = baseManifest({
    hooks: hookEntries(),
    tools: { submit: { description: "Return the output.", usage: "./tools/submit/README.md", stop: true } }
  });
  await withDir(manifest, { hooks: true }, async (dir) => {
    const toolDir = path.join(dir, "tools", "submit");
    fs.mkdirSync(toolDir, { recursive: true });
    fs.writeFileSync(path.join(toolDir, "README.md"), "Submit.\n");
    fs.writeFileSync(path.join(toolDir, "run"), [
      "#!/usr/bin/env node",
      "let data = \"\";",
      "process.stdin.setEncoding(\"utf8\");",
      "process.stdin.on(\"data\", (chunk) => { data += chunk; });",
      "process.stdin.on(\"end\", () => {",
      "  process.stdout.write(JSON.stringify({ answer: \"submitted\", citations: [\"fixtures/compact.md\"] }));",
      "  process.stdout.write(String.fromCharCode(10));",
      "});",
      ""
    ].join("\n"));
    fs.chmodSync(path.join(toolDir, "run"), 0o755);
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_LOG: path.join(dir, "events.log"),
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "submit", arguments: {} }] } }
      ])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "{\"answer\":\"submitted\",\"citations\":[\"fixtures/compact.md\"]}\n");
    assert.equal(readLog(dir).length, 1);
    const ons = fs.readFileSync(path.join(dir, "events.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line).hook.on);
    assert.deepEqual(ons, ["before_model", "before_tool", "after_tool", "before_return"]);
  });
});

test("a failing stop tool exits 1 after after_tool", async () => {
  const manifest = baseManifest({
    hooks: hookEntries(),
    tools: { submit: { description: "Return the output.", usage: "./tools/submit/README.md", stop: true } }
  });
  await withDir(manifest, { hooks: true }, async (dir) => {
    const toolDir = path.join(dir, "tools", "submit");
    fs.mkdirSync(toolDir, { recursive: true });
    fs.writeFileSync(path.join(toolDir, "README.md"), "Submit.\n");
    fs.writeFileSync(path.join(toolDir, "run"), [
      "#!/usr/bin/env node",
      "let data = \"\";",
      "process.stdin.setEncoding(\"utf8\");",
      "process.stdin.on(\"data\", (chunk) => { data += chunk; });",
      "process.stdin.on(\"end\", () => { process.exit(3); });",
      ""
    ].join("\n"));
    fs.chmodSync(path.join(toolDir, "run"), 0o755);
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_LOG: path.join(dir, "events.log"),
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "submit", arguments: {} }] } }
      ])
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(readLog(dir).length, 1);
    const ons = fs.readFileSync(path.join(dir, "events.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line).hook.on);
    assert.deepEqual(ons, ["before_model", "before_tool", "after_tool"]);
  });
});

test("a skill call becomes an unsupported-kind tool message and a later final JSON can succeed", async () => {
  const manifest = baseManifest({
    tools: {
      "wikipedia-research": {
        type: "skill",
        description: "Citation-backed Wikipedia extraction.",
        source: { forge: "github", repo: "joshuaroll/wikipedia-research-skill" }
      }
    }
  });
  await withDir(manifest, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([
        { message: { toolCalls: [{ name: "wikipedia-research", arguments: { topic: "manifold" } }] } },
        okStep(OK)
      ])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${OK}\n`);
    const requests = readLog(dir);
    assert.equal(requests[0].tools[0].name, "wikipedia-research");
    assert.equal(requests[0].tools[0].source, undefined);
    assert.equal(requests[0].tools[0].type, undefined);
    assert.equal(requests[1].messages.at(-1).content, "{\"error\":\"unsupported tool kind\",\"kind\":\"skill\"}");
  });
});

test("bad input and a missing prompt exit 2 before the model starts", async () => {
  await withDir(baseManifest(), {}, async (dir) => {
    const bad = await cli(dir, "{}");
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, "");
    assert.equal(fs.existsSync(path.join(dir, "model.log")), false);
  });
  const manifest = baseManifest({ prompt: "./prompt.txt" });
  await withDir(manifest, {}, async (dir) => {
    const missing = await cli(dir, "{\"question\":\"q\"}");
    assert.equal(missing.status, 2);
    assert.equal(missing.stdout, "");
    assert.match(missing.stderr, /missing prompt file/);
    assert.equal(fs.existsSync(path.join(dir, "model.log")), false);
  });
});

test("--input is the user message even when stdin is not JSON", async () => {
  await withDir(baseManifest(), {}, async (dir) => {
    fs.writeFileSync(path.join(dir, "question.json"), "{\"question\":\"from file\"}\n");
    const result = await cli(dir, "not json", {}, ["--manifest", "manifest.json", "--input", "question.json", "--model-cmd", scriptedModel]);
    assert.equal(result.status, 0);
    assert.equal(readLog(dir)[0].messages[2].content, "{\"question\":\"from file\"}");
  });
});

test("the default manifest path is ./manifest.json", async () => {
  await withDir(baseManifest(), {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {}, ["--model-cmd", scriptedModel]);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${OK}\n`);
  });
});

test("required config and a bad boolean exit 2", async () => {
  const secret = baseManifest({
    config: [{ name: "FILE_TOKEN", type: "secret", required: true, description: "token" }]
  });
  await withDir(secret, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}");
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /missing config FILE_TOKEN/);
    assert.equal(fs.existsSync(path.join(dir, "model.log")), false);
  });
  const flag = baseManifest({
    config: [{ name: "FILE_FLAG", type: "boolean", required: true, description: "flag" }]
  });
  await withDir(flag, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", { FILE_FLAG: "yes" });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /invalid boolean config FILE_FLAG/);
  });
});

test("absent input is omitted when there is no input schema", async () => {
  const manifest = baseManifest();
  delete manifest.input;
  await withDir(manifest, {}, async (dir) => {
    const result = await cli(dir, " \n");
    assert.equal(result.status, 0);
    assert.deepEqual(readLog(dir)[0].messages, [
      { role: "system", content: "First goal.\nSecond goal." },
      { role: "system", content: "Use tools." }
    ]);
  });
});

test("before_return that breaks the output schema exits 1 with empty stdout", async () => {
  await withDir(baseManifest({ hooks: hookEntries() }), { hooks: true }, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_SCRIPT: JSON.stringify([
        null,
        { ok: true, messages: null, tool: null, output: { answer: "" }, log: null, error: null }
      ])
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /output schema validation failed/);
  });
});

test("before_return with no output schema writes the hook value", async () => {
  const manifest = baseManifest({ hooks: hookEntries() });
  delete manifest.output;
  const hookOut = { anything: true, extra: 1 };
  await withDir(manifest, { hooks: true }, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      HOOK_SCRIPT: JSON.stringify([
        null,
        { ok: true, messages: null, tool: null, output: hookOut, log: null, error: null }
      ]),
      MANIFOLD_FAKE_STEPS: JSON.stringify([okStep(JSON.stringify({ ignored: true }))])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${JSON.stringify(hookOut)}\n`);
  });
});

test("a prompt symlink outside the manifest directory exits 2 before the model starts", async () => {
  await withDir(baseManifest({ prompt: "./prompt.txt" }), {}, async (dir) => {
    const hold = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
    try {
      const outside = path.join(hold, "secret.txt");
      fs.writeFileSync(outside, "SECRET-BYTES\n");
      fs.symlinkSync(outside, path.join(dir, "prompt.txt"));
      const result = await cli(dir, "{\"question\":\"q\"}");
      assert.equal(result.status, 2);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /prompt path escapes manifest directory/);
      assert.equal(fs.existsSync(path.join(dir, "model.log")), false);
    } finally {
      fs.rmSync(hold, { recursive: true, force: true });
    }
  });
});

test("a manifest with no output schema writes the parsed candidate", async () => {
  const manifest = baseManifest();
  delete manifest.output;
  const body = JSON.stringify({ anything: true });
  await withDir(manifest, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}", {
      MANIFOLD_FAKE_STEPS: JSON.stringify([okStep(body)])
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `${body}\n`);
  });
});

test("startup manifest failures exit 2 with empty stdout", async () => {
  await withDir(baseManifest(), {}, async (dir) => {
    const missing = await cli(dir, "{\"question\":\"q\"}", {}, ["--manifest", "missing.json", "--model-cmd", scriptedModel]);
    assert.equal(missing.status, 2);
    assert.equal(missing.stdout, "");
    assert.match(missing.stderr, /manifest unreadable/);
  });
  const badSchema = baseManifest();
  badSchema.output = { type: "object", required: "answer" };
  await withDir(badSchema, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}");
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.equal(fs.existsSync(path.join(dir, "model.log")), false);
  });
  const badChoice = baseManifest({ policy: { maxSteps: 2, toolChoice: "maybe" } });
  await withDir(badChoice, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /invalid toolChoice/);
  });
  const noId = baseManifest();
  noId.model = {};
  await withDir(noId, {}, async (dir) => {
    const result = await cli(dir, "{\"question\":\"q\"}");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /manifest model.id missing/);
  });
  await withDir(baseManifest(), {}, async (dir) => {
    fs.writeFileSync(path.join(dir, "manifest.json"), "[]\n");
    const result = await cli(dir, "{\"question\":\"q\"}");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /manifest must be an object/);
  });
});

test("sources do not open the network", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.dependencies), ["ajv"]);
  assert.equal(pkg.devDependencies, undefined);
  const files = [
    ...fs.readdirSync(path.join(root, "src")).map((name) => path.join(root, "src", name)),
    path.join(root, "bin", "manifold")
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    assert.equal(text.includes("/work"), false, file);
    assert.doesNotMatch(text, /node:https|node:http|node:net|node:tls|undici|MANIFOLD_FAKE_MODEL|MANIFOLD_FAKE_STEPS|console\.log/, file);
  }
});
