import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgv } from "../src/argv.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const bin = path.join(root, "bin", "manifold");

function runCli(args) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-argv-"));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME ?? "" },
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => {
      fs.rmSync(cwd, { recursive: true, force: true });
      resolve({ status, stdout, stderr });
    });
    child.stdin.end();
  });
}

test("package.json points bin at ./bin/manifold and depends only on ajv", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.name, "@manifold/runtime");
  assert.equal(pkg.version, "1.0.0");
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, "module");
  assert.deepEqual(pkg.bin, { manifold: "./bin/manifold" });
  assert.deepEqual(pkg.engines, { node: ">=22" });
  assert.deepEqual(pkg.dependencies, { ajv: "^8.17.1" });
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(pkg.scripts.test, "node --test test/*.test.js");
  assert.equal(fs.readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node\n"), true);
});

test("parseArgv accepts space form and equals form", () => {
  assert.deepEqual(parseArgv(["--manifest", "a.json", "--input", "b.json", "--model-cmd", "model"]), {
    manifest: "a.json",
    input: "b.json",
    modelCmd: "model"
  });
  assert.deepEqual(parseArgv(["--manifest=a.json", "--input=b.json", "--model-cmd=model"]), {
    manifest: "a.json",
    input: "b.json",
    modelCmd: "model"
  });
  assert.deepEqual(parseArgv([]), { manifest: null, input: null, modelCmd: null });
});

test("parseArgv rejects unknown flags, missing values, and positionals", () => {
  assert.deepEqual(parseArgv(["--foo"]), { error: "unknown flag --foo" });
  assert.deepEqual(parseArgv(["--foo=bar"]), { error: "unknown flag --foo" });
  assert.deepEqual(parseArgv(["-h"]), { error: "unknown flag -h" });
  assert.deepEqual(parseArgv(["--manifest"]), { error: "missing value for --manifest" });
  assert.deepEqual(parseArgv(["--manifest="]), { error: "missing value for --manifest" });
  assert.deepEqual(parseArgv(["extra"]), { error: "unexpected argument extra" });
});

test("CLI exits 2 with empty stdout when argv or the model command is unusable", async () => {
  const unknown = await runCli(["--foo"]);
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, "");
  assert.match(unknown.stderr, /unknown flag --foo/);

  const missing = await runCli(["--input"]);
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /missing value for --input/);

  const positional = await runCli(["manifest.json"]);
  assert.equal(positional.status, 2);
  assert.equal(positional.stdout, "");
  assert.match(positional.stderr, /unexpected argument manifest.json/);

  const noModel = await runCli([]);
  assert.equal(noModel.status, 2);
  assert.equal(noModel.stdout, "");
  assert.match(noModel.stderr, /model command missing/);
});
