import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = path.join(root, "bin", "manifold");
const fakeModel = path.join(root, "test", "fixtures", "fake-model.js");
const citationsRun = path.join(root, "test", "fixtures", "citations-run.js");
const hooksFixture = path.join(root, "test", "fixtures", "hooks");

const GOALS = [
  "Return findings a person can verify from the citations.",
  "Produce an answer a later step can check."
];
const PROMPT = "Research the question. Use tools. Return only the output schema. Each citation must be a path the tool returned.";
const QUESTION = "What does the compact hook do?";
const GOLDEN = "{\"answer\":\"The compact hook runs on before_model.\",\"citations\":[\"fixtures/compact.md\"]}\n";

function manifest() {
  const pkg = { ecosystem: "npm", name: "@manifold/hooks", version: "1.0.0" };
  return {
    name: "citation-researcher",
    version: "1.0.0",
    goals: GOALS,
    model: { id: "gpt-4o-mini" },
    prompt: PROMPT,
    input: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      required: ["question"],
      properties: { question: { type: "string", minLength: 1 } }
    },
    output: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      required: ["answer", "citations"],
      properties: {
        answer: { type: "string", minLength: 1 },
        citations: { type: "array", items: { type: "string", minLength: 1 } }
      }
    },
    policy: { maxSteps: 8, toolChoice: "auto" },
    tools: {
      citations: {
        description: "Search local fixture files and return citation paths a person can open.",
        usage: "./tools/citations/README.md",
        progress: "query"
      }
    },
    hooks: [
      { id: "compact", package: pkg, on: "before_model" },
      { id: "redact-secrets", package: pkg, on: "before_tool" },
      { id: "log-tool", package: pkg, on: "after_tool" },
      { id: "check-output", package: pkg, on: "before_return" }
    ]
  };
}

function layout() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-golden-"));
  fs.writeFileSync(path.join(dir, "package.json"), "{\"type\":\"module\"}\n");
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest()));
  fs.mkdirSync(path.join(dir, "fixtures"), { recursive: true });
  fs.writeFileSync(path.join(dir, "fixtures", "compact.md"), "The compact hook runs on before_model.\n");
  fs.writeFileSync(path.join(dir, "fixtures", "redact.md"), "The redact-secrets hook runs on before_tool.\n");
  const toolDir = path.join(dir, "tools", "citations");
  fs.mkdirSync(toolDir, { recursive: true });
  fs.copyFileSync(citationsRun, path.join(toolDir, "run"));
  fs.chmodSync(path.join(toolDir, "run"), 0o755);
  fs.writeFileSync(path.join(toolDir, "README.md"), "Search local fixture files and return citation paths a person can open.\n");
  const dest = path.join(dir, "node_modules", "@manifold", "hooks");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.symlinkSync(hooksFixture, dest);
  return dir;
}

function run(dir, question) {
  fs.chmodSync(fakeModel, 0o755);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, "--manifest", "manifest.json", "--model-cmd", fakeModel], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME ?? "",
        MANIFOLD_MODEL_LOG: path.join(dir, "model.log"),
        HOOK_LOG: path.join(dir, "events.log")
      },
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(JSON.stringify({ question }));
  });
}

test("golden question returns the compact citation", async () => {
  const dir = layout();
  try {
    const result = await run(dir, QUESTION);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, GOLDEN);
    const requests = fs.readFileSync(path.join(dir, "model.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(requests.length, 2);
    assert.equal(requests[0].model.id, "gpt-4o-mini");
    assert.deepEqual(requests[0].model.fallback, []);
    assert.equal(requests[0].model.images, false);
    assert.deepEqual(requests[0].model.providerTools, []);
    assert.equal(Object.hasOwn(requests[0].model, "reasoning"), false);
    assert.deepEqual(requests[0].policy, { toolChoice: "auto", parallelToolCalls: false, maxSteps: 8 });
    assert.equal(requests[0].step, 1);
    assert.equal(requests[1].step, 2);
    assert.deepEqual(requests[0].messages, [
      { role: "system", content: GOALS.join("\n") },
      { role: "system", content: PROMPT },
      { role: "user", content: JSON.stringify({ question: QUESTION }) }
    ]);
    assert.equal(requests[0].messages.some((message) => message.role === "tool"), false);
    assert.equal(requests[0].tools[0].name, "citations");
    assert.equal(requests[0].tools[0].description, "Search local fixture files and return citation paths a person can open.");
    assert.deepEqual(requests[0].tools[0].parameters.properties, { query: { type: "string" } });
    assert.equal(requests[0].tools[0].stop, undefined);
    assert.equal(requests[1].messages.at(-2).toolCalls[0].id, "c1_0");
    assert.deepEqual(requests[1].messages.at(-2).toolCalls[0].arguments, { query: QUESTION });
    assert.equal(requests[1].messages.at(-1).role, "tool");
    assert.equal(requests[1].messages.at(-1).name, "citations");
    assert.deepEqual(JSON.parse(requests[1].messages.at(-1).content), {
      matches: [{ citation: "fixtures/compact.md", excerpt: "The compact hook runs on before_model." }]
    });
    assert.equal(fs.readFileSync(path.join(dir, "hooks.log"), "utf8"), `${JSON.stringify({
      event: "after_tool",
      hook: "log-tool",
      agent: "citation-researcher",
      step: 1,
      tool: "citations",
      callId: "c1_0",
      ok: true,
      arguments: { query: QUESTION },
      result: { matches: [{ citation: "fixtures/compact.md", excerpt: "The compact hook runs on before_model." }] }
    })}\n`);
    const events = fs.readFileSync(path.join(dir, "events.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(events.map((event) => `${event.hook.id}:${event.hook.on}:${event.step}`), [
      "compact:before_model:1",
      "redact-secrets:before_tool:1",
      "log-tool:after_tool:1",
      "compact:before_model:2",
      "check-output:before_return:2"
    ]);
    assert.equal(events[1].tool.arguments.query, QUESTION);
    assert.equal(events[1].tool.result, null);
    assert.equal(events[1].tool.isError, false);
    assert.equal(events[4].output.answer, "The compact hook runs on before_model.");
    assert.equal(events[4].outputSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a question with no matching fixture still returns the empty-match answer", async () => {
  const dir = layout();
  try {
    const result = await run(dir, "zzzzzz");
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "{\"answer\":\"No citation matched the question.\",\"citations\":[]}\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
