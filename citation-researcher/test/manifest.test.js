import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MANIFEST = `{
  "$schema": "../spec/schema/manifest.schema.json",
  "name": "citation-researcher",
  "description": "Answer a question with citation-backed findings.",
  "version": "1.0.0",
  "author": "manifold",
  "license": "MIT",
  "goals": [
    "Return findings a person can verify from the citations.",
    "Produce an answer a later step can check."
  ],
  "model": {
    "id": "gpt-4o-mini"
  },
  "prompt": "Research the question. Use tools. Return only the output schema. Each citation must be a path the tool returned.",
  "input": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "additionalProperties": false,
    "required": ["question"],
    "properties": {
      "question": { "type": "string", "minLength": 1 }
    }
  },
  "output": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "additionalProperties": false,
    "required": ["answer", "citations"],
    "properties": {
      "answer": { "type": "string", "minLength": 1 },
      "citations": {
        "type": "array",
        "items": { "type": "string", "minLength": 1 }
      }
    }
  },
  "policy": {
    "maxSteps": 8,
    "toolChoice": "auto"
  },
  "tools": {
    "citations": {
      "description": "Search local fixture files and return citation paths a person can open.",
      "usage": "./tools/citations/README.md",
      "progress": "query"
    }
  },
  "hooks": [
    {
      "id": "compact",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "before_model"
    },
    {
      "id": "redact-secrets",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "before_tool"
    },
    {
      "id": "log-tool",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "after_tool"
    },
    {
      "id": "check-output",
      "package": {
        "ecosystem": "npm",
        "name": "@manifold/hooks",
        "version": "1.0.0"
      },
      "on": "before_return"
    }
  ]
}
`;

test("manifest.json matches the contract", async () => {
  const bytes = await readFile(path.join(project, "manifest.json"), "utf8");
  assert.equal(bytes, MANIFEST);
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.runtime, undefined);
  assert.equal(manifest.agents, undefined);
  assert.equal(manifest.config, undefined);
  assert.equal(Object.keys(manifest.tools).join(","), "citations");
  assert.deepEqual(
    manifest.hooks.map((hook) => `${hook.id} ${hook.on}`),
    [
      "compact before_model",
      "redact-secrets before_tool",
      "log-tool after_tool",
      "check-output before_return",
    ],
  );
});

test("fixture lines are the compact and redact sentences", async () => {
  const compact = await readFile(path.join(project, "fixtures", "compact.md"), "utf8");
  const redact = await readFile(path.join(project, "fixtures", "redact.md"), "utf8");
  assert.equal(compact, "The compact hook runs on before_model.\n");
  assert.equal(redact, "The redact-secrets hook runs on before_tool.\n");
});

test("citations README is human text", async () => {
  const readme = await readFile(
    path.join(project, "tools", "citations", "README.md"),
    "utf8",
  );
  assert.match(readme, /citations/);
  assert.match(readme, /query/);
  assert.match(readme, /excerpt/);
  assert.match(readme, /fixtures\//);
  assert.match(readme, /does not parse/i);
  assert.doesNotMatch(readme, /python3/);
  assert.doesNotMatch(readme, /MANIFOLD_FAKE_MODEL/);
  assert.doesNotMatch(readme, /citation-researcher\/build/);
});
