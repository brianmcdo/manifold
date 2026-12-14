import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { validateManifest } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const specimen = path.join(repo, "spec/example/manifest.json");
const specimenFull = path.join(repo, "spec/example/manifest.full.json");
const schemaPath = path.join(repo, "spec/schema/manifest.schema.json");

function run(args, cwd = repo) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
  });
}

test("validate spec/example/manifest.json", () => {
  const result = run(["validate", "--manifest", specimen]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

test("validate spec/example/manifest.full.json", () => {
  const result = run(["validate", "--manifest", specimenFull]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});

test("validateManifest accepts spec/example/manifest.json", () => {
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  const manifest = JSON.parse(fs.readFileSync(specimen, "utf8"));
  assert.deepEqual(validateManifest(manifest, schema), { ok: true });
});

test("missing name exits 1", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question.",
    output: { type: "object" },
  })}\n`);
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^: must have required property 'name'$/m);
});

test("output required string exits 1", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "citation-researcher",
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question.",
    output: { type: "object", required: "answer" },
  })}\n`);
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^\/output\/required: must be array$/m);
});

test("output that fails the Draft 2020-12 meta-schema exits 1", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify({
    name: "citation-researcher",
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question.",
    output: { type: "object", minLength: true },
  })}\n`);
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^\/output\/minLength: must be integer$/m);
});

test("invalid JSON exits 2", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "manifest.json");
  fs.writeFileSync(file, "{");
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `invalid JSON: ${file}\n`);
});

test("unreadable manifest exits 2", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "manifold-val-")), "missing.json");
  const result = run(["validate", "--manifest", file]);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `unreadable path: ${file}\n`);
});

test("repo discovery walks up from the CLI when cwd has no schema", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-cwd-"));
  const result = run(["validate", "--manifest", specimen], outside);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
});

test("validate from a nested cwd finds the repo", () => {
  const result = run(["validate", "--manifest", specimen], path.join(repo, "bootloader"));
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
});
