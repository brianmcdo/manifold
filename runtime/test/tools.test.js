import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RuntimeExit } from "../src/exit.js";
import { classifyTool, executeCall } from "../src/tools.js";

const echoSource = fileURLToPath(new URL("./fixtures/echo/run", import.meta.url));

function manifestWith(tools) {
  return { tools };
}

function localTool(usage) {
  return { description: "Tool.", usage };
}

test("classifyTool distinguishes local, skill, package, and mcp", () => {
  assert.equal(classifyTool({ description: "d", usage: "./tools/echo/README.md" }), "local");
  assert.equal(classifyTool({ type: "skill", description: "d", usage: "./tools/echo/README.md" }), "skill");
  assert.equal(classifyTool({ type: "mcp", description: "d" }), "mcp");
  assert.equal(classifyTool({ package: { name: "x" }, description: "d" }), "package");
});

test("executeCall spawns run with empty argv, the usage directory as cwd, and JSON stdin", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  const runPath = path.join(toolDir, "run");
  fs.copyFileSync(echoSource, runPath);
  fs.chmodSync(runPath, 0o755);
  fs.writeFileSync(path.join(toolDir, "README.md"), "Echo.\n");
  const log = path.join(dir, "echo.log");
  process.env.ECHO_LOG = log;
  try {
    const result = await executeCall(
      manifestWith({ echo: localTool("./tools/echo/README.md") }),
      dir,
      "echo",
      { query: "hi" }
    );
    assert.deepEqual(result, { value: { ok: true, query: "hi" }, isError: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(log, "utf8")), {
      stdin: { query: "hi" },
      argv: [],
      cwd: toolDir
    });
  } finally {
    delete process.env.ECHO_LOG;
    delete process.env.ECHO_STDOUT;
    delete process.env.ECHO_STATUS;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("executeCall returns synthetic results and exits 2 when the path escapes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const missingDir = path.join(dir, "tools", "missing");
  fs.mkdirSync(missingDir, { recursive: true });
  const missing = await executeCall(
    manifestWith({ t: localTool("./tools/missing/README.md") }),
    dir,
    "t",
    {}
  );
  assert.deepEqual(missing, {
    value: { error: "tool executable not found", path: path.join(missingDir, "run") },
    isError: true
  });

  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  const runPath = path.join(toolDir, "run");
  fs.copyFileSync(echoSource, runPath);
  fs.chmodSync(runPath, 0o755);
  process.env.ECHO_STATUS = "4";
  const failed = await executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {});
  assert.deepEqual(failed, { value: { error: "tool failed", status: 4 }, isError: true });
  delete process.env.ECHO_STATUS;
  process.env.ECHO_STDOUT = "not-json\n";
  const nonJson = await executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {});
  assert.deepEqual(nonJson, { value: { error: "tool returned non-json" }, isError: true });
  delete process.env.ECHO_STDOUT;

  const unknown = await executeCall(manifestWith({}), dir, "nope", {});
  assert.deepEqual(unknown, { value: { error: "unknown tool", name: "nope" }, isError: true });
  const skill = await executeCall(manifestWith({ wiki: { type: "skill", description: "d" } }), dir, "wiki", {});
  assert.deepEqual(skill, { value: { error: "unsupported tool kind", kind: "skill" }, isError: true });
  const packaged = await executeCall(
    manifestWith({ pkg: { package: { name: "x" }, description: "d" } }),
    dir,
    "pkg",
    {}
  );
  assert.deepEqual(packaged, { value: { error: "unsupported tool kind", kind: "package" }, isError: true });
  const mcp = await executeCall(manifestWith({ remote: { type: "mcp", description: "d" } }), dir, "remote", {});
  assert.deepEqual(mcp, { value: { error: "unsupported tool kind", kind: "mcp" }, isError: true });

  await assert.rejects(
    () => executeCall(manifestWith({ bad: localTool("./../../escape/README.md") }), dir, "bad", {}),
    (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "tool path escapes manifest directory"
  );
  fs.rmSync(dir, { recursive: true, force: true });
});
