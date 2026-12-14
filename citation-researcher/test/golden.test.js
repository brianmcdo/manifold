import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const bootloader = path.join(repoRoot, "bootloader", "bin", "manifold-bootloader");
const manifest = path.join(repoRoot, "citation-researcher", "manifest.json");
const localBuild = path.join(repoRoot, "citation-researcher", "build");
const GOLDEN_IN = '{"question":"What does the compact hook do?"}\n';
const GOLDEN_OUT =
  '{"answer":"The compact hook runs on before_model.","citations":["fixtures/compact.md"]}\n';

function spawnText(command, args, { cwd, input, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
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

test("golden question through a dir build", async () => {
  try {
    await access(bootloader);
  } catch {
    assert.fail(`bootloader is not built: ${bootloader}`);
  }

  const out = await mkdtemp(path.join(tmpdir(), "citation-researcher-"));
  const env = { ...process.env };
  delete env.MANIFOLD_MODEL_CMD;
  delete env.MANIFOLD_FAKE_MODEL;
  try {
    const built = await spawnText(
      process.execPath,
      [
        bootloader,
        "build",
        "--manifest",
        manifest,
        "--repo",
        repoRoot,
        "--out",
        out,
        "--engine",
        "dir",
      ],
      { cwd: repoRoot },
    );
    assert.equal(
      built.code,
      0,
      `bootloader build failed (${built.code}): ${built.stderr}`,
    );
    const info = JSON.parse(built.stdout);
    assert.equal(info.ok, true);
    assert.equal(info.name, "citation-researcher");
    assert.equal(info.version, "1.0.0");
    assert.equal(info.engine, "dir");
    assert.equal(info.image, null);
    assert.equal(path.resolve(info.out), path.resolve(out));
    assert.equal(
      path.resolve(info.env.MANIFOLD_MODEL_CMD),
      path.join(path.resolve(info.out), "fixtures", "fake-model"),
    );
    await access(path.join(out, "bin", "manifold"));
    await access(path.join(out, "tools", "citations", "run"));
    await access(path.join(out, "fixtures", "compact.md"));
    await access(path.join(out, "fixtures", "fake-model"));

    const ran = await spawnText(info.command[0], info.command.slice(1), {
      cwd: info.cwd,
      env,
      input: GOLDEN_IN,
    });
    assert.equal(ran.code, 0, ran.stderr);
    assert.equal(ran.stdout, GOLDEN_OUT);
  } finally {
    await rm(out, { recursive: true, force: true });
  }

  await assert.rejects(() => access(localBuild), { code: "ENOENT" });
});
