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

const WRAPPER = `#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"
if [ -d "$ROOT/node_modules" ]; then
  NODE_PATH="$ROOT/node_modules\${NODE_PATH:+:$NODE_PATH}"
  export NODE_PATH
fi
if [ -z "\${MANIFOLD_MODEL_CMD:-}" ] && [ -f "$ROOT/fixtures/fake-model" ]; then
  MANIFOLD_MODEL_CMD="$ROOT/fixtures/fake-model"
  export MANIFOLD_MODEL_CMD
fi
exec "$ROOT/runtime/bin/manifold" "$@"
`;

const FULL_DOCKERFILE = `FROM node:22-bookworm-slim
WORKDIR /app
COPY manifest.json build-info.json /app/
COPY bin /app/bin
COPY runtime /app/runtime
COPY node_modules /app/node_modules
COPY tools /app/tools
COPY fixtures /app/fixtures
ENV NODE_PATH=/app/node_modules
ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model
USER node
ENTRYPOINT ["/app/bin/manifold"]
CMD ["--manifest", "manifest.json"]
`;

const PLAIN_DOCKERFILE = `FROM node:22-bookworm-slim
WORKDIR /app
COPY manifest.json build-info.json /app/
COPY bin /app/bin
COPY runtime /app/runtime
ENV NODE_PATH=/app/node_modules
USER node
ENTRYPOINT ["/app/bin/manifold"]
CMD ["--manifest", "manifest.json"]
`;

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function buildAgent() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-layout-"));
  const result = run([
    "build",
    "--manifest",
    manifestPath,
    "--runtime",
    runtimeDir,
    "--hooks",
    hooksDir,
    "--out",
    out,
    "--engine",
    "dir",
  ]);
  return { result, out: path.resolve(out) };
}

test("Dockerfile and wrapper default MANIFOLD_MODEL_CMD", () => {
  const { result, out } = buildAgent();
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.env, { MANIFOLD_MODEL_CMD: path.join(out, "fixtures", "fake-model") });
  assert.equal(fs.readFileSync(path.join(out, "Dockerfile"), "utf8"), FULL_DOCKERFILE);
  assert.equal(fs.readFileSync(path.join(out, "bin", "manifold"), "utf8"), WRAPPER);
  assert.equal((fs.statSync(path.join(out, "bin", "manifold")).mode & 0o111) !== 0, true);

  const env = { ...process.env };
  delete env.MANIFOLD_MODEL_CMD;
  delete env.NODE_PATH;
  const started = spawnSync(path.join(out, "bin", "manifold"), ["--manifest", "manifest.json"], {
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), "manifold-cwd-")),
    env,
    encoding: "utf8",
  });
  assert.equal(started.status, 0, started.stderr);
  const payload = JSON.parse(started.stdout);
  assert.equal(fs.realpathSync(payload.cwd), fs.realpathSync(out));
  assert.deepEqual(payload.argv, ["--manifest", "manifest.json"]);
  assert.equal(payload.modelCmd, path.join(out, "fixtures", "fake-model"));
  assert.equal(payload.nodePath.split(":")[0], path.join(out, "node_modules"));

  const preset = spawnSync(path.join(out, "bin", "manifold"), ["--manifest", "manifest.json"], {
    cwd: os.tmpdir(),
    env: { ...env, MANIFOLD_MODEL_CMD: "/tmp/preset-model" },
    encoding: "utf8",
  });
  assert.equal(preset.status, 0, preset.stderr);
  assert.equal(JSON.parse(preset.stdout).modelCmd, "/tmp/preset-model");
});

test("a manifest without fixtures leaves env empty and omits the model ENV", () => {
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
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-layout-"));
  const missingHooks = path.join(os.tmpdir(), "manifold-hooks-missing-not-created");
  const result = run([
    "build",
    "--manifest",
    file,
    "--runtime",
    runtimeDir,
    "--hooks",
    missingHooks,
    "--out",
    out,
    "--engine",
    "dir",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.env, {});
  assert.equal(fs.readFileSync(path.join(out, "Dockerfile"), "utf8"), PLAIN_DOCKERFILE);
  const env = { ...process.env };
  delete env.MANIFOLD_MODEL_CMD;
  delete env.NODE_PATH;
  const started = spawnSync(path.join(out, "bin", "manifold"), ["--manifest", "manifest.json"], {
    cwd: fs.mkdtempSync(path.join(os.tmpdir(), "manifold-cwd-")),
    env,
    encoding: "utf8",
  });
  assert.equal(started.status, 0, started.stderr);
  const payload = JSON.parse(started.stdout);
  assert.equal(fs.realpathSync(payload.cwd), fs.realpathSync(out));
  assert.equal(payload.modelCmd, null);
  assert.equal(payload.nodePath, null);
});
