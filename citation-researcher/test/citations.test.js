import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runPath = path.join(project, "tools", "citations", "run");
const COMPACT = "The compact hook runs on before_model.";
const REDACT = "The redact-secrets hook runs on before_tool.";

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

function runTool(input, script = runPath) {
  return spawnText(process.execPath, [script], {
    cwd: path.dirname(script),
    input,
  });
}

function expectOk(result, matches) {
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, `${JSON.stringify({ matches })}\n`);
}

function expectFail(result, line) {
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `${line}\n`);
}

async function withCopy(files, fn) {
  const root = await mkdtemp(path.join(tmpdir(), "citations-"));
  try {
    const toolDir = path.join(root, "tools", "citations");
    await mkdir(toolDir, { recursive: true });
    await writeFile(path.join(toolDir, "package.json"), "{\"type\":\"module\"}\n");
    await copyFile(runPath, path.join(toolDir, "run"));
    await chmod(path.join(toolDir, "run"), 0o755);
    for (const [rel, text] of Object.entries(files)) {
      const dest = path.join(root, rel);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, text);
    }
    await fn(path.join(toolDir, "run"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("golden query returns compact.md from an executable ESM tool", async () => {
  const info = await stat(runPath);
  assert.ok(info.mode & 0o111);
  const pkg = await readFile(
    path.join(project, "tools", "citations", "package.json"),
    "utf8",
  );
  assert.equal(pkg, "{\"type\":\"module\"}\n");
  const result = await runTool(
    `${JSON.stringify({ query: "What does the compact hook do?" })}\n`,
  );
  expectOk(result, [{ citation: "fixtures/compact.md", excerpt: COMPACT }]);
});

test("hook matches both fixture files in path order", async () => {
  const result = await runTool(`${JSON.stringify({ query: "hook", extra: true })}\n`);
  expectOk(result, [
    { citation: "fixtures/compact.md", excerpt: COMPACT },
    { citation: "fixtures/redact.md", excerpt: REDACT },
  ]);
});

test("a stoplist-only query returns no matches", async () => {
  const result = await runTool(
    `${JSON.stringify({ query: "what does the do with from that this and for how when where which who why can are was has" })}\n`,
  );
  expectOk(result, []);
});

test("an unknown token returns no matches", async () => {
  const result = await runTool(`${JSON.stringify({ query: "zzzz" })}\n`);
  expectOk(result, []);
});

test("a missing query exits 1 with empty stdout", async () => {
  expectFail(await runTool("{}\n"), "query is missing");
  expectFail(await runTool(""), "query is missing");
  expectFail(await runTool(`${JSON.stringify({ query: 1 })}\n`), "query is missing");
});

test("a quoted query still matches compact and hook", async () => {
  const result = await runTool(
    `${JSON.stringify({ query: "the \"compact\" hook" })}\n`,
  );
  expectOk(result, [{ citation: "fixtures/compact.md", excerpt: COMPACT }]);
});

test("orders paths and picks excerpts by the match rules", async () => {
  await withCopy(
    {
      "fixtures/m.md": "sortme middle\n",
      "fixtures/a.md": "sortme first\n",
      "fixtures/skip.py": "sortme\n",
      "fixtures/skip.sh": "sortme\n",
      "fixtures/wrap.md": "alpha only\r\nbeta only\r\n",
      "fixtures/cr.md": "gamma token\r\n",
      "fixtures/sub.md": "compaction count\n",
    },
    async (script) => {
      expectOk(await runTool(`${JSON.stringify({ query: "sortme" })}\n`, script), [
        { citation: "fixtures/a.md", excerpt: "sortme first" },
        { citation: "fixtures/m.md", excerpt: "sortme middle" },
      ]);
      expectOk(await runTool(`${JSON.stringify({ query: "alpha beta" })}\n`, script), [
        { citation: "fixtures/wrap.md", excerpt: "alpha only" },
      ]);
      expectOk(await runTool(`${JSON.stringify({ query: "gamma" })}\n`, script), [
        { citation: "fixtures/cr.md", excerpt: "gamma token" },
      ]);
      expectOk(await runTool(`${JSON.stringify({ query: "compact" })}\n`, script), [
        { citation: "fixtures/sub.md", excerpt: "compaction count" },
      ]);
    },
  );
});

test("a missing fixtures directory exits 1 even when no tokens remain", async () => {
  await withCopy({}, async (script) => {
    expectFail(
      await runTool(`${JSON.stringify({ query: "what does the" })}\n`, script),
      "fixtures/ is missing",
    );
  });
});
