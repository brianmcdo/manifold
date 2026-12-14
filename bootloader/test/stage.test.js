import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { localDigest } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const agentDir = path.join(here, "fixtures/agent");
const runtimeDir = path.join(here, "fixtures/runtime-ok");
const hooksDir = path.join(here, "fixtures/hooks-ok");
const manifestPath = path.join(agentDir, "manifest.json");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function digestDir(dir) {
  const root = path.resolve(dir);
  const files = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  walk(root);
  files.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  const hash = crypto.createHash("sha256");
  for (const rel of files) {
    hash.update(rel, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(path.join(root, ...rel.split("/"))));
    hash.update(Buffer.from([0]));
  }
  return `sha256-${hash.digest("base64")}`;
}

function copyAgent(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-agent-"));
  fs.cpSync(agentDir, dir, { recursive: true });
  const file = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  mutate(manifest);
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return file;
}

function build(manifestFile, extra = []) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    manifestFile,
    "--runtime",
    runtimeDir,
    "--hooks",
    hooksDir,
    "--out",
    out,
    "--engine",
    "dir",
    "--repo",
    repo,
    ...extra,
  ]);
  return { result, out: path.resolve(out) };
}

test("localDigest matches the hooks tree algorithm", () => {
  assert.equal(localDigest(hooksDir), digestDir(hooksDir));
});

test("build --engine dir copies the citations tool directory and fixtures", () => {
  const { result, out } = build(manifestPath);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const body = JSON.parse(result.stdout);
  assert.equal(result.stdout, `${JSON.stringify(body)}\n`);
  assert.deepEqual(Object.keys(body).sort(), [
    "command",
    "cwd",
    "engine",
    "env",
    "image",
    "name",
    "ok",
    "out",
    "version",
  ]);
  assert.equal(body.ok, true);
  assert.equal(body.name, "citation-researcher");
  assert.equal(body.version, "1.0.0");
  assert.equal(body.out, out);
  assert.equal(body.cwd, out);
  assert.deepEqual(body.command, [path.join(out, "bin", "manifold"), "--manifest", "manifest.json"]);
  assert.equal(body.image, null);
  assert.equal(body.engine, "dir");
  assert.deepEqual(body.env, {
    MANIFOLD_MODEL_CMD: path.join(out, "fixtures", "fake-model"),
  });
  assert.equal(fs.existsSync(path.join(out, "keep.txt")), false);
  assert.deepEqual(fs.readFileSync(path.join(out, "manifest.json")), fs.readFileSync(manifestPath));
  const copied = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.equal("runtime" in copied, false);
  assert.equal(copied.tools.citations.usage, "./tools/citations/README.md");
  assert.equal(
    fs.readFileSync(path.join(out, "tools/citations/README.md"), "utf8"),
    "Search local fixture files and return citation paths a person can open.\n",
  );
  assert.equal(fs.readFileSync(path.join(out, "tools/citations/note.txt"), "utf8"), "neighbor\n");
  assert.equal(fs.readFileSync(path.join(out, "tools/citations/run"), "utf8"), fs.readFileSync(path.join(agentDir, "tools/citations/run"), "utf8"));
  assert.equal(fs.readFileSync(path.join(out, "fixtures/compact.md"), "utf8"), "The compact hook runs on before_model.\n");
  assert.equal(fs.existsSync(path.join(out, "fixtures/fake-model")), true);
  assert.equal(fs.existsSync(path.join(out, "README.md")), false);
  assert.equal(fs.existsSync(path.join(out, "notes.txt")), false);
  assert.equal(fs.existsSync(path.join(out, "test")), false);
  assert.equal(fs.readFileSync(path.join(out, "runtime/src/keep.js"), "utf8"), "export const keep = true;\n");
  assert.equal(fs.readFileSync(path.join(out, "runtime/node_modules/left-pad/index.js"), "utf8"), "keep\n");
  assert.equal(fs.existsSync(path.join(out, "runtime/.git")), false);
  assert.equal(fs.existsSync(path.join(out, "node_modules/left-pad")), false);
  assert.equal(
    fs.readFileSync(path.join(out, "node_modules/@manifold/hooks/extra.js"), "utf8"),
    "export const extra = true\n",
  );
  assert.equal(fs.existsSync(path.join(out, "node_modules/@manifold/hooks/node_modules")), false);
  assert.equal(fs.existsSync(path.join(out, "node_modules/@manifold/hooks/.git")), false);
  assert.equal((fs.statSync(path.join(out, "runtime/bin/manifold")).mode & 0o111) !== 0, true);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.bootloader, "1.0.0");
  assert.equal(info.name, "citation-researcher");
  assert.equal(info.version, "1.0.0");
  assert.equal(info.runtime.kind, "default");
  assert.equal(info.runtime.path, path.resolve(runtimeDir));
  assert.equal(info.runtime.command, "manifold");
  assert.deepEqual(info.runtime.args, ["--manifest", "manifest.json"]);
  assert.equal(info.engine, "dir");
  assert.deepEqual(info.tools, [{ id: "citations", usage: "./tools/citations/README.md" }]);
  assert.deepEqual(info.packages, [{
    ecosystem: "npm",
    name: "@manifold/hooks",
    version: "1.0.0",
    resolved: "file:hooks",
    integrity: digestDir(hooksDir),
  }]);
});

test("default --out is bootloader/dist/<name>", () => {
  const expected = path.join(repo, "bootloader/dist/citation-researcher");
  fs.rmSync(expected, { recursive: true, force: true });
  try {
    const result = run([
      "build",
      "--manifest",
      manifestPath,
      "--runtime",
      runtimeDir,
      "--hooks",
      hooksDir,
      "--engine",
      "dir",
    ]);
    assert.equal(result.status, 0, result.stderr);
    const body = JSON.parse(result.stdout);
    assert.equal(body.out, expected);
    assert.equal(body.cwd, expected);
  } finally {
    fs.rmSync(expected, { recursive: true, force: true });
  }
});

test("empty agents, config, and providerTools still build", () => {
  const file = copyAgent((manifest) => {
    manifest.agents = {};
    manifest.config = [];
    manifest.model.providerTools = [];
  });
  const { result } = build(file);
  assert.equal(result.status, 0, result.stderr);
});

test("git runtime stand-in reports local-git and does not compare ref", () => {
  const file = copyAgent((manifest) => {
    manifest.runtime = {
      source: {
        forge: "github",
        host: "github.com",
        repo: "manifold/runtime",
        ref: "c0ffee0000000000000000000000000000000001",
      },
      command: "manifold",
      args: ["--manifest", "manifest.json"],
    };
  });
  const { result, out } = build(file);
  assert.equal(result.status, 0, result.stderr);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.runtime.kind, "local-git");
  assert.equal(info.runtime.path, path.resolve(runtimeDir));
  assert.deepEqual(info.runtime.args, ["--manifest", "manifest.json"]);
});

test("a prompt file is copied and a missing usage file exits 3", () => {
  const promptFile = copyAgent((manifest) => {
    manifest.prompt = "./prompt.txt";
  });
  fs.writeFileSync(path.join(path.dirname(promptFile), "prompt.txt"), "instructions\n");
  const copied = build(promptFile);
  assert.equal(copied.result.status, 0, copied.result.stderr);
  assert.equal(fs.readFileSync(path.join(copied.out, "prompt.txt"), "utf8"), "instructions\n");

  const missing = copyAgent((manifest) => {
    manifest.tools.citations.usage = "./tools/missing/README.md";
  });
  const failed = build(missing);
  assert.equal(failed.result.status, 3);
  assert.equal(failed.result.stdout, "");
  assert.equal(failed.result.stderr, "usage file not found: ./tools/missing/README.md\n");
  assert.equal(fs.readFileSync(path.join(failed.out, "keep.txt"), "utf8"), "old");
});

test("an escaping usage path exits 2", () => {
  const file = copyAgent((manifest) => {
    manifest.tools.citations.usage = "./../../secret.md";
  });
  const { result, out } = build(file);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /usage path escapes the manifest directory: \.\/\.\.\/\.\.\/secret\.md/);
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
});

test("missing runtime/bin/manifold exits 3", () => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-rt-"));
  fs.writeFileSync(path.join(runtime, "package.json"), "{}\n");
  const { result } = build(manifestPath, ["--runtime", runtime]);
  assert.equal(result.status, 3);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "runtime/bin/manifold not found\n");
});

test("runtime dependencies without node_modules exit 3", () => {
  for (const key of ["dependencies", "optionalDependencies"]) {
    const runtime = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-rt-"));
    fs.mkdirSync(path.join(runtime, "bin"));
    fs.writeFileSync(path.join(runtime, "bin/manifold"), "#!/bin/sh\nexit 0\n");
    fs.writeFileSync(path.join(runtime, "package.json"), `${JSON.stringify({ [key]: { "left-pad": "1.3.0" } })}\n`);
    const { result, out } = build(manifestPath, ["--runtime", runtime]);
    assert.equal(result.status, 3, key);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "runtime/node_modules not found\n");
    assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
  }
});

test("hooks package identity exits 3 and hook dependencies exit 4", () => {
  const badName = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  fs.cpSync(hooksDir, badName, { recursive: true });
  const namePkg = JSON.parse(fs.readFileSync(path.join(badName, "package.json"), "utf8"));
  namePkg.name = "@manifold/other";
  fs.writeFileSync(path.join(badName, "package.json"), `${JSON.stringify(namePkg)}\n`);
  const named = build(manifestPath, ["--hooks", badName]);
  assert.equal(named.result.status, 3);
  assert.equal(named.result.stderr, "hooks package must be @manifold/hooks@1.0.0\n");
  assert.equal(fs.readFileSync(path.join(named.out, "keep.txt"), "utf8"), "old");

  const badDeps = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-hooks-"));
  fs.cpSync(hooksDir, badDeps, { recursive: true });
  const depsPkg = JSON.parse(fs.readFileSync(path.join(badDeps, "package.json"), "utf8"));
  depsPkg.dependencies = { "left-pad": "1.3.0" };
  fs.writeFileSync(path.join(badDeps, "package.json"), `${JSON.stringify(depsPkg)}\n`);
  const deps = build(manifestPath, ["--hooks", badDeps]);
  assert.equal(deps.result.status, 4);
  assert.equal(deps.result.stdout, "");
  assert.equal(deps.result.stderr, "hooks dependencies are not installed by the bootloader\n");
  assert.equal(fs.readFileSync(path.join(deps.out, "keep.txt"), "utf8"), "old");
});

test("hook integrity must match localDigest", () => {
  const digest = digestDir(hooksDir);
  const match = copyAgent((manifest) => {
    manifest.hooks[0].package.integrity = digest;
  });
  const ok = build(match);
  assert.equal(ok.result.status, 0, ok.result.stderr);
  const info = JSON.parse(fs.readFileSync(path.join(ok.out, "build-info.json"), "utf8"));
  assert.equal(info.packages[0].integrity, digest);

  const mismatch = copyAgent((manifest) => {
    manifest.hooks[0].package.integrity = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  });
  const bad = build(mismatch);
  assert.equal(bad.result.status, 1);
  assert.equal(bad.result.stdout, "");
  assert.match(bad.result.stderr, /^integrity does not match: compact$/m);
  assert.equal(fs.readFileSync(path.join(bad.out, "keep.txt"), "utf8"), "old");
});

test("a manifest with no hooks does not read hooks/", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-plain-"));
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "plain-agent",
    description: "No local fixtures.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Answer.",
    output: { type: "object", additionalProperties: false },
  })}\n`);
  const missingHooks = path.join(os.tmpdir(), "manifold-hooks-missing-not-created");
  const { result, out } = build(file, ["--hooks", missingHooks]);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.env, {});
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.deepEqual(info.packages, []);
  assert.deepEqual(info.tools, []);
  assert.equal(fs.existsSync(path.join(out, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(out, "fixtures")), false);
  assert.equal(fs.existsSync(path.join(out, "tools")), false);
});
