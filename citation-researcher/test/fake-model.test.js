import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modelPath = path.join(project, "fixtures", "fake-model");
const COMPACT = "The compact hook runs on before_model.";
const REDACT = "The redact-secrets hook runs on before_tool.";
const QUESTION = "What does the compact hook do?";

function spawnText(command, args, { cwd, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
    child.stdin.end(input ?? "");
  });
}

function ask(request) {
  return spawnText(process.execPath, [modelPath], {
    cwd: project,
    input: `${JSON.stringify(request)}\n`,
  });
}

function request(messages) {
  return {
    model: {
      id: "gpt-4o-mini",
      fallback: [],
      images: false,
      providerTools: [],
    },
    policy: {
      toolChoice: "auto",
      parallelToolCalls: false,
      maxSteps: 8,
    },
    step: 1,
    messages,
    tools: [
      {
        name: "citations",
        description: "Search local fixture files and return citation paths a person can open.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
          additionalProperties: true,
        },
      },
    ],
  };
}

function user(question) {
  return { role: "user", content: JSON.stringify({ question }) };
}

const opening = [
  {
    role: "system",
    content:
      "Return findings a person can verify from the citations.\nProduce an answer a later step can check.",
  },
  {
    role: "system",
    content:
      "Research the question. Use tools. Return only the output schema. Each citation must be a path the tool returned.",
  },
  user(QUESTION),
];

function toolMessage(matches, id) {
  return {
    role: "tool",
    name: "citations",
    toolCallId: id,
    content: JSON.stringify({ matches }),
  };
}

function expectMessage(result, message) {
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, `${JSON.stringify({ message })}\n`);
}

test("the first turn calls citations with the user question", async () => {
  const info = await stat(modelPath);
  assert.ok(info.mode & 0o111);
  const pkg = await readFile(path.join(project, "fixtures", "package.json"), "utf8");
  assert.equal(pkg, "{\"type\":\"module\"}\n");
  const result = await ask(request(opening));
  expectMessage(result, {
    role: "assistant",
    content: "",
    toolCalls: [{ name: "citations", arguments: { query: QUESTION } }],
  });
});

test("query is the user question unchanged", async () => {
  const question = "Where is the redact hook?";
  const result = await ask(request([opening[0], user(question)]));
  expectMessage(result, {
    role: "assistant",
    content: "",
    toolCalls: [{ name: "citations", arguments: { query: question } }],
  });
});

test("a tool match becomes answer and citations", async () => {
  const result = await ask(
    request([
      ...opening,
      toolMessage([{ citation: "fixtures/compact.md", excerpt: COMPACT }], "c1_0"),
    ]),
  );
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: COMPACT,
      citations: ["fixtures/compact.md"],
    }),
  });
});

test("empty matches return the no-citation answer", async () => {
  const result = await ask(request([...opening, toolMessage([], "c1_0")]));
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: "No citation matched the question.",
      citations: [],
    }),
  });
});

test("citations keep match order and the answer is the first excerpt", async () => {
  const result = await ask(
    request([
      ...opening,
      toolMessage(
        [
          { citation: "fixtures/redact.md", excerpt: REDACT },
          { citation: "fixtures/compact.md", excerpt: COMPACT },
        ],
        "c1_0",
      ),
    ]),
  );
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: REDACT,
      citations: ["fixtures/redact.md", "fixtures/compact.md"],
    }),
  });
});

test("the last tool message wins", async () => {
  const result = await ask(
    request([
      ...opening,
      toolMessage([{ citation: "fixtures/redact.md", excerpt: REDACT }], "c1_0"),
      toolMessage([{ citation: "fixtures/compact.md", excerpt: COMPACT }], "c2_0"),
    ]),
  );
  expectMessage(result, {
    role: "assistant",
    content: JSON.stringify({
      answer: COMPACT,
      citations: ["fixtures/compact.md"],
    }),
  });
});

test("invalid stdin exits 1 with empty stdout", async () => {
  const result = await spawnText(process.execPath, [modelPath], {
    cwd: project,
    input: "nope",
  });
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "request is not JSON\n");
});
