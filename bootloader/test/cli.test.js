import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findRepo, imageTag, parseArgs } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

test("missing subcommand exits 2", () => {
  const result = run([]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "missing subcommand\n");
});

test("missing --manifest exits 2", () => {
  const result = run(["validate"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "--manifest is required\n");
});

test("unknown flag exits 2", () => {
  const result = run(["validate", "--manifest", "manifest.json", "--nope", "1"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "unknown flag --nope\n");
});

test("validate rejects --runtime", () => {
  const result = run(["validate", "--manifest", "manifest.json", "--runtime", "runtime"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "unknown flag --runtime\n");
});

test("positional argument exits 2", () => {
  const result = run(["validate", "manifest.json"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "positional arguments are not accepted\n");
});

test("invalid --engine exits 2", () => {
  const result = run(["build", "--manifest", "manifest.json", "--engine", "kvm"]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "invalid --engine\n");
});

test("--repo without the schema exits 2", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-repo-"));
  const result = run(["validate", "--manifest", "manifest.json", "--repo", empty]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "repo root not found\n");
});

test("findRepo walks upward and returns null outside a repo", () => {
  assert.equal(findRepo(path.join(repo, "bootloader", "test")), repo);
  assert.equal(findRepo(repo), repo);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-outside-"));
  assert.equal(findRepo(outside), null);
});

test("imageTag replaces + with -", () => {
  assert.equal(imageTag("citation-researcher", "1.0.0"), "citation-researcher:1.0.0");
  assert.equal(imageTag("citation-researcher", "1.0.0+build.1"), "citation-researcher:1.0.0-build.1");
});

test("parseArgs keeps build flags", () => {
  const parsed = parseArgs([
    "node",
    "manifold-bootloader",
    "build",
    "--manifest",
    "manifest.json",
    "--engine",
    "dir",
    "--runtime",
    "rt",
    "--hooks",
    "hk",
    "--out",
    "out",
    "--tag",
    "citation-researcher:1.0.0",
    "--schema",
    "schema.json",
    "--repo",
    "repo",
  ]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "build");
  assert.deepEqual(parsed.flags, {
    manifest: "manifest.json",
    engine: "dir",
    runtime: "rt",
    hooks: "hk",
    out: "out",
    tag: "citation-researcher:1.0.0",
    schema: "schema.json",
    repo: "repo",
  });
});

test("a repeated flag keeps the last value", () => {
  const parsed = parseArgs([
    "node",
    "manifold-bootloader",
    "build",
    "--manifest",
    "first.json",
    "--manifest",
    "second.json",
    "--runtime",
    "one",
    "--runtime",
    "two",
  ]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.flags.manifest, "second.json");
  assert.equal(parsed.flags.runtime, "two");
});
