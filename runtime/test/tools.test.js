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
  try {
    const result = await executeCall(
      manifestWith({ echo: localTool("./tools/echo/README.md") }),
      dir,
      "echo",
      { query: "hi" }
    );
    assert.deepEqual(result, { value: { ok: true, query: "hi" }, isError: false });
    const logged = JSON.parse(fs.readFileSync(path.join(toolDir, "echo.log"), "utf8"));
    assert.deepEqual(logged.stdin, { query: "hi" });
    assert.deepEqual(logged.argv, []);
    assert.equal(fs.realpathSync(logged.cwd), fs.realpathSync(toolDir));
  } finally {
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
  fs.writeFileSync(path.join(toolDir, "echo-control.json"), JSON.stringify({ status: 4 }));
  const failed = await executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {});
  assert.deepEqual(failed, { value: { error: "tool failed", status: 4 }, isError: true });
  fs.writeFileSync(path.join(toolDir, "echo-control.json"), JSON.stringify({ stdout: "not-json\n" }));
  const nonJson = await executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {});
  assert.deepEqual(nonJson, { value: { error: "tool returned non-json" }, isError: true });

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

const SPAWN_ENV_KEYS = new Set([
  "PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
  "NODE_PATH", "USER", "LOGNAME", "SHELL"
]);

test("executeCall passes only the allowlisted environment", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(path.join(toolDir, "README.md"), "Echo.\n");
  fs.writeFileSync(path.join(toolDir, "run"), [
    "#!/usr/bin/env node",
    "process.stdout.write(JSON.stringify({ keys: Object.keys(process.env), tz: process.env.TZ ?? null }));",
    ""
  ].join("\n"));
  fs.chmodSync(path.join(toolDir, "run"), 0o755);
  const saved = {
    SECRET_TOKEN: process.env.SECRET_TOKEN,
    MANIFOLD_MODEL_CMD: process.env.MANIFOLD_MODEL_CMD,
    TZ: process.env.TZ
  };
  process.env.SECRET_TOKEN = "super-secret";
  process.env.MANIFOLD_MODEL_CMD = "/tmp/should-not-pass";
  process.env.TZ = "UTC";
  try {
    const result = await executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {});
    assert.equal(result.isError, false);
    assert.equal(result.value.keys.includes("SECRET_TOKEN"), false);
    assert.equal(result.value.keys.includes("MANIFOLD_MODEL_CMD"), false);
    assert.equal(result.value.keys.includes("PATH"), true);
    assert.equal(result.value.tz, "UTC");
    for (const key of result.value.keys) {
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

test("a run symlink outside the manifest directory exits 2 and is not executed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
  const marker = path.join(outside, "ran");
  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(path.join(toolDir, "README.md"), "Echo.\n");
  const outsideRun = path.join(outside, "run");
  fs.writeFileSync(outsideRun, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
  fs.chmodSync(outsideRun, 0o755);
  fs.symlinkSync(outsideRun, path.join(toolDir, "run"));
  try {
    await assert.rejects(
      () => executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {}),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "tool path escapes manifest directory"
    );
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("a tool directory symlink outside the manifest directory exits 2", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
  fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
  fs.writeFileSync(path.join(outside, "README.md"), "Echo.\n");
  fs.copyFileSync(echoSource, path.join(outside, "run"));
  fs.chmodSync(path.join(outside, "run"), 0o755);
  fs.symlinkSync(outside, path.join(dir, "tools", "echo"));
  try {
    await assert.rejects(
      () => executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {}),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "tool path escapes manifest directory"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("a usage symlink outside the manifest directory exits 2", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(path.join(outside, "README.md"), "outside\n");
  fs.symlinkSync(path.join(outside, "README.md"), path.join(toolDir, "README.md"));
  fs.copyFileSync(echoSource, path.join(toolDir, "run"));
  fs.chmodSync(path.join(toolDir, "run"), 0o755);
  try {
    await assert.rejects(
      () => executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {}),
      (err) => err instanceof RuntimeExit && err.exitCode === 2 && err.message === "tool path escapes manifest directory"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("a missing run stays a tool error when the lexical path is inside", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
  fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
  fs.symlinkSync(outside, path.join(dir, "tools", "gone"));
  fs.writeFileSync(path.join(outside, "README.md"), "Gone.\n");
  try {
    const missing = await executeCall(manifestWith({ t: localTool("./tools/gone/README.md") }), dir, "t", {});
    assert.deepEqual(missing, {
      value: { error: "tool executable not found", path: path.join(dir, "tools", "gone", "run") },
      isError: true
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("a tool that exits without reading stdin does not crash the harness", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(path.join(toolDir, "README.md"), "Echo.\n");
  fs.writeFileSync(path.join(toolDir, "run"), "#!/bin/sh\nexit 0\n");
  fs.chmodSync(path.join(toolDir, "run"), 0o755);
  try {
    const result = await executeCall(
      manifestWith({ echo: localTool("./tools/echo/README.md") }),
      dir,
      "echo",
      { blob: "x".repeat(2 * 1024 * 1024) }
    );
    assert.equal(result.isError, true);
    assert.equal(typeof result.value.error, "string");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("tool stdout above 8 MiB is an error result", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-tools-"));
  const toolDir = path.join(dir, "tools", "echo");
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(path.join(toolDir, "README.md"), "Echo.\n");
  fs.writeFileSync(path.join(toolDir, "run"), [
    "#!/usr/bin/env node",
    "process.stdout.write(\"z\".repeat(8 * 1024 * 1024 + 64));",
    ""
  ].join("\n"));
  fs.chmodSync(path.join(toolDir, "run"), 0o755);
  try {
    const result = await executeCall(manifestWith({ echo: localTool("./tools/echo/README.md") }), dir, "echo", {});
    assert.deepEqual(result, { value: { error: "tool output too large" }, isError: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
