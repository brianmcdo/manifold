import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const runtimeDir = path.join(here, "fixtures/runtime-ok");
const hooksDir = path.join(here, "fixtures/hooks-ok");
const manifestPath = path.join(here, "fixtures/agent/manifest.json");

function run(args, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

function buildArgs(engine, manifestFile = manifestPath) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-engine-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  return {
    out,
    args: [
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
      engine,
      "--repo",
      repo,
    ],
  };
}

function fakeEngine(binName, infoStatus, buildStatus) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-bin-"));
  const log = path.join(dir, "calls.log");
  const script = `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
if [ "$1" = "info" ]; then
  exit ${infoStatus}
fi
exit ${buildStatus}
`;
  fs.writeFileSync(path.join(dir, binName), script);
  fs.chmodSync(path.join(dir, binName), 0o755);
  return { dir, log };
}

function infoFailed(command) {
  const result = spawnSync(command, ["info"], { stdio: "ignore", timeout: 5000 });
  if (result.error && result.error.code === "ETIMEDOUT") return false;
  return result.status !== 0;
}

test("build skips docker and podman when docker info fails", () => {
  const engine = infoFailed("docker") && infoFailed("podman") ? "auto" : "dir";
  const { out, args } = buildArgs(engine);
  const result = run(args);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(result.stdout, `${JSON.stringify(body)}\n`);
  assert.equal(body.engine, "dir");
  assert.equal(body.image, null);
  assert.equal(body.out, path.resolve(out));
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(out, "Dockerfile")), true);
  assert.equal(fs.existsSync(path.join(out, "build-info.json")), true);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.engine, "dir");
});

test("auto selects dir when docker info fails and does not build", () => {
  const fake = fakeEngine("docker", 1, 1);
  const { out, args } = buildArgs("auto");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.engine, "dir");
  assert.equal(body.image, null);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(out, "Dockerfile")), true);
  assert.deepEqual(body.env, {
    MANIFOLD_MODEL_CMD: path.join(path.resolve(out), "fixtures", "fake-model"),
  });
  assert.equal(fs.readFileSync(fake.log, "utf8"), "info\n");
});

test("--engine dir never calls docker", () => {
  const fake = fakeEngine("docker", 1, 1);
  const { args } = buildArgs("dir");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).engine, "dir");
  assert.equal(fs.existsSync(fake.log), false);
});

test("--engine docker exits 5 when docker info fails", () => {
  const fake = fakeEngine("docker", 1, 1);
  const { out, args } = buildArgs("docker");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /docker info failed/);
  assert.equal(fs.existsSync(path.join(out, "keep.txt")), false);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.equal(fs.existsSync(path.join(out, "Dockerfile")), true);
  assert.equal(fs.existsSync(path.join(out, "bin", "manifold")), true);
  const info = JSON.parse(fs.readFileSync(path.join(out, "build-info.json"), "utf8"));
  assert.equal(info.engine, "docker");
});

test("--engine podman exits 5 when podman info fails", () => {
  const fake = fakeEngine("podman", 1, 1);
  const { out, args } = buildArgs("podman");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /podman info failed/);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
});

test("docker build failure exits 5 after the dist directory is written", () => {
  const fake = fakeEngine("docker", 0, 1);
  const { out, args } = buildArgs("docker");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 5);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /docker build failed/);
  assert.equal(fs.existsSync(path.join(out, "manifest.json")), true);
  assert.match(fs.readFileSync(fake.log, "utf8"), /^info\nbuild -t citation-researcher:1\.0\.0 -f Dockerfile \.\n$/);
});

test("a successful fake docker build records the tag and replaces +", () => {
  const fake = fakeEngine("docker", 0, 0);
  const { out, args } = buildArgs("docker");
  const result = run(args, { PATH: fake.dir });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.engine, "docker");
  assert.equal(body.image, "citation-researcher:1.0.0");
  assert.equal(body.out, path.resolve(out));
  assert.equal(
    fs.readFileSync(fake.log, "utf8"),
    "info\nbuild -t citation-researcher:1.0.0 -f Dockerfile .\n",
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-plus-"));
  fs.cpSync(path.dirname(manifestPath), dir, { recursive: true });
  const plusFile = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(plusFile, "utf8"));
  manifest.version = "1.0.0+build.1";
  fs.writeFileSync(plusFile, `${JSON.stringify(manifest)}\n`);
  const plusFake = fakeEngine("docker", 0, 0);
  const plus = buildArgs("auto", plusFile);
  const plusResult = run(plus.args, { PATH: plusFake.dir });
  assert.equal(plusResult.status, 0, plusResult.stderr);
  const plusBody = JSON.parse(plusResult.stdout);
  assert.equal(plusBody.image, "citation-researcher:1.0.0-build.1");
  assert.equal(plusBody.engine, "docker");
  assert.match(fs.readFileSync(plusFake.log, "utf8"), /build -t citation-researcher:1\.0\.0-build\.1 -f Dockerfile \./);
});
