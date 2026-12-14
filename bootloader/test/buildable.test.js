import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertBuildable } from "../lib/bootloader.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const cli = path.join(repo, "bootloader/bin/manifold-bootloader");
const specimen = path.join(repo, "spec/example/manifest.json");
const specimenFull = path.join(repo, "spec/example/manifest.full.json");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

function baseManifest() {
  return {
    name: "citation-researcher",
    description: "Answer a question with citation-backed findings.",
    version: "1.0.0",
    author: "manifold",
    license: "MIT",
    model: { id: "gpt-4o-mini" },
    prompt: "Research the question. Use tools. Return only the output schema.",
    input: {
      type: "object",
      additionalProperties: false,
      required: ["question"],
      properties: { question: { type: "string", minLength: 1 } },
    },
    output: {
      type: "object",
      additionalProperties: false,
      required: ["answer", "citations"],
      properties: {
        answer: { type: "string", minLength: 1 },
        citations: { type: "array", items: { type: "string", minLength: 1 } },
      },
    },
    tools: {
      citations: {
        description: "Search local fixture files and return citation paths a person can open.",
        usage: "./tools/citations/README.md",
        progress: "query",
      },
    },
  };
}

function buildManifest(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-buildable-"));
  const manifest = baseManifest();
  mutate(manifest);
  const file = path.join(dir, "manifest.json");
  fs.writeFileSync(file, `${JSON.stringify(manifest)}\n`);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    file,
    "--out",
    out,
    "--engine",
    "dir",
    "--repo",
    repo,
  ]);
  return { result, out };
}

test("build spec/example/manifest.json exits 4", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    specimen,
    "--out",
    out,
    "--engine",
    "dir",
    "--repo",
    repo,
  ]);
  assert.equal(result.status, 4);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "skill tools are not built in v1: wikipedia-research\n");
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
  const manifest = JSON.parse(fs.readFileSync(specimen, "utf8"));
  assert.deepEqual(assertBuildable(manifest), {
    ok: false,
    code: 4,
    message: "skill tools are not built in v1: wikipedia-research",
  });
});

test("build spec/example/manifest.full.json exits 4", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-out-"));
  fs.writeFileSync(path.join(out, "keep.txt"), "old");
  const result = run([
    "build",
    "--manifest",
    specimenFull,
    "--out",
    out,
    "--engine",
    "dir",
  ]);
  assert.equal(result.status, 4);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "provider tools are not built in v1\n");
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
});

test("build of a schema failure exits 1 and keeps --out", () => {
  const { result, out } = buildManifest((manifest) => {
    delete manifest.name;
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /must have required property 'name'/);
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
});

const cases = [
  [
    "agents",
    (manifest) => {
      manifest.agents = {
        checker: {
          description: "Check citations.",
          source: {
            forge: "github",
            repo: "manifold/checker",
            ref: "c0ffee0000000000000000000000000000000003",
          },
        },
      };
    },
    "agents are not built in v1",
  ],
  [
    "config",
    (manifest) => {
      manifest.config = [{
        name: "WIKI_LANG",
        type: "text",
        required: false,
        description: "Wikipedia language code.",
      }];
    },
    "config is not built in v1",
  ],
  [
    "provider tools",
    (manifest) => {
      manifest.model.providerTools = ["web_search"];
    },
    "provider tools are not built in v1",
  ],
  [
    "hook package",
    (manifest) => {
      manifest.hooks = [{
        id: "compact",
        package: { ecosystem: "npm", name: "@other/hooks", version: "1.0.0" },
        on: "before_model",
      }];
    },
    "hook package must be npm @manifold/hooks@1.0.0",
  ],
  [
    "package tool",
    (manifest) => {
      manifest.tools = {
        web: {
          description: "Search the web for information",
          package: { ecosystem: "npm", name: "@manifold/search", version: "1.2.0" },
        },
      };
    },
    "package tools are not built in v1: web",
  ],
  [
    "mcp tool",
    (manifest) => {
      manifest.tools = {
        workspace: {
          type: "mcp",
          description: "Read files in the workspace.",
          protocol: "stdio",
          package: {
            ecosystem: "npm",
            name: "@modelcontextprotocol/server-filesystem",
            version: "2.4.3",
          },
        },
      };
    },
    "mcp tools are not built in v1: workspace",
  ],
  [
    "git runtime repo",
    (manifest) => {
      manifest.runtime = {
        source: {
          forge: "github",
          repo: "other/runtime",
          ref: "c0ffee0000000000000000000000000000000001",
        },
        command: "manifold",
        args: ["--manifest", "manifest.json"],
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "package runtime",
    (manifest) => {
      manifest.runtime = {
        source: { ecosystem: "npm", name: "@manifold/runtime", version: "1.0.0" },
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "runtime host",
    (manifest) => {
      manifest.runtime = {
        source: {
          forge: "github",
          host: "gitlab.example.com",
          repo: "manifold/runtime",
          ref: "c0ffee0000000000000000000000000000000001",
        },
        command: "manifold",
        args: ["--manifest", "manifest.json"],
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "runtime args",
    (manifest) => {
      manifest.runtime = {
        source: {
          forge: "github",
          repo: "manifold/runtime",
          ref: "c0ffee0000000000000000000000000000000001",
        },
        command: "manifold",
        args: ["--manifest", "other.json"],
      };
    },
    "runtime must be omitted or the manifold/runtime git pin",
  ],
  [
    "parent prompt",
    (manifest) => {
      manifest.prompt = "../secret";
    },
    "prompt path must not start with ../",
  ],
];

for (const [label, mutate, message] of cases) {
  test(`build exits 4 for ${label}`, () => {
    const { result, out } = buildManifest(mutate);
    assert.equal(result.status, 4);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, `${message}\n`);
    assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "old");
  });
}
